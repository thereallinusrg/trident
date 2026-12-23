// SPDX-License-Identifier: AGPL-3.0-only
#include "mediapreparer.h"

#include <QDateTime>
#include <QDir>
#include <QtEndian>
#include <QFile>
#include <QFileInfo>
#include <QImage>
#include <QImageReader>
#include <QImageWriter>
#include <QMetaObject>
#include <QMimeDatabase>
#include <QProcess>
#include <QPointer>
#include <QRunnable>
#include <QThreadPool>
#include <QUuid>

namespace {

// mirrors ud/app/ui/modal/media-message/index.ts (resizeImage) and common/network/protocol/constants.ts
const int ImageMaxSize = 2000;
const int ImageQuality = 85;
const int ThumbnailMaxSize = 512;   // CSP_THUMBNAIL_MAX_SIZE
const int ThumbnailQuality = 80;    // CSP_THUMBNAIL_QUALITY
// Sailfish's video thumbnailer (what Nemo.Thumbnailer runs for videos). It scales the frame to fit the box, up or down,
// so the frame gives the video's aspect ratio, not its size (#137).
const char VideoThumbnailer[] = "/usr/bin/thumbnaild-video";
const int VideoFrameBox = 1920;
const int VideoThumbnailerTimeout = 15000;

QImage fit(const QImage &image, int maxSize)
{
    if (image.width() <= maxSize && image.height() <= maxSize) {
        return image;
    }
    return image.scaled(maxSize, maxSize, Qt::KeepAspectRatio, Qt::SmoothTransformation);
}

QString write(const QString &dir, const QImage &image, const char *format, int quality, QString *error)
{
    const QString path = QDir(dir).filePath(QUuid::createUuid().toString().mid(1, 36) + "."
                                            + QString::fromLatin1(format).toLower());
    QImageWriter writer(path, format);
    writer.setQuality(quality);
    // JPEG has no alpha; PNG keeps it.
    const QImage out = qstrcmp(format, "JPG") == 0 && image.hasAlphaChannel()
        ? image.convertToFormat(QImage::Format_RGB32) : image;
    if (!writer.write(out)) {
        *error = writer.errorString();
        QFile::remove(path);
        return QString();
    }
    // Owner only, like the media cache: these are the user's pictures, decoded.
    QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return path;
}

class PrepareTask : public QRunnable
{
public:
    PrepareTask(MediaPreparer *preparer, const QString &outboxDir, const QString &requestId, const QString &path,
                bool sendAsFile)
        : m_preparer(preparer), m_outboxDir(outboxDir), m_requestId(requestId), m_path(path),
          m_sendAsFile(sendAsFile)
    {
    }

    void run() override
    {
        QString error;
        const QVariantMap file = MediaPreparer::prepareFile(m_outboxDir, m_path, m_sendAsFile, &error);
        // Queued: the signals reach QML on the main thread, if the preparer still exists.
        if (file.isEmpty()) {
            QMetaObject::invokeMethod(m_preparer.data(), "failed", Qt::QueuedConnection,
                                      Q_ARG(QString, m_requestId), Q_ARG(QString, error));
        } else {
            QMetaObject::invokeMethod(m_preparer.data(), "prepared", Qt::QueuedConnection,
                                      Q_ARG(QString, m_requestId), Q_ARG(QVariantMap, file));
        }
    }

private:
    QPointer<MediaPreparer> m_preparer;
    QString m_outboxDir;
    QString m_requestId;
    QString m_path;
    bool m_sendAsFile;
};

// A frame of the video, as Desktop takes one for the thumbnail (common/utils/video.ts), or a null image.
QImage videoFrame(const QString &dir, const QString &path)
{
    const QString framePath = QDir(dir).filePath(QUuid::createUuid().toString().mid(1, 36) + ".jpg");
    QProcess thumbnailer;
    thumbnailer.setProcessChannelMode(QProcess::ForwardedChannels);
    thumbnailer.start(QString::fromLatin1(VideoThumbnailer),
                      QStringList() << path << "-w" << QString::number(VideoFrameBox) << "-h"
                                    << QString::number(VideoFrameBox) << "-o" << framePath);
    QImage frame;
    if (thumbnailer.waitForFinished(VideoThumbnailerTimeout) && thumbnailer.exitStatus() == QProcess::NormalExit
        && thumbnailer.exitCode() == 0) {
        frame.load(framePath);
    } else {
        thumbnailer.kill();
        thumbnailer.waitForFinished();
    }
    QFile::remove(framePath);
    return frame;
}

// Walks the boxes in [begin, end) of an MP4/QuickTime file, into moov and trak, for the first tkhd with a size: audio
// tracks have 0×0. Width and height are a tkhd's last 8 bytes, 16.16 fixed point (ISO 14496-12, 8.3.2).
QSize findTrackSize(QFile &file, qint64 begin, qint64 end, int depth)
{
    for (qint64 pos = begin; pos + 8 <= end;) {
        if (!file.seek(pos)) {
            return QSize();
        }
        const QByteArray header = file.read(16);
        if (header.size() < 8) {
            return QSize();
        }
        const uchar *bytes = reinterpret_cast<const uchar *>(header.constData());
        qint64 size = qFromBigEndian<quint32>(bytes);
        qint64 headerSize = 8;
        if (size == 1 && header.size() == 16) {
            size = qint64(qFromBigEndian<quint64>(bytes + 8));
            headerSize = 16;
        } else if (size == 0) {
            size = end - pos;
        }
        if (size < headerSize || size > end - pos) {
            return QSize();
        }
        const QByteArray type = header.mid(4, 4);
        if ((type == "moov" || type == "trak") && depth < 2) {
            const QSize found = findTrackSize(file, pos + headerSize, pos + size, depth + 1);
            if (found.isValid()) {
                return found;
            }
        } else if (type == "tkhd" && size >= headerSize + 84 && file.seek(pos + size - 8)) {
            const QByteArray last = file.read(8);
            if (last.size() == 8) {
                const uchar *wh = reinterpret_cast<const uchar *>(last.constData());
                const QSize trackSize(int(qFromBigEndian<quint32>(wh) >> 16),
                                      int(qFromBigEndian<quint32>(wh + 4) >> 16));
                if (!trackSize.isEmpty()) {
                    return trackSize;
                }
            }
        }
        pos += size;
    }
    return QSize();
}

} // namespace

QSize MediaPreparer::videoTrackSize(const QString &path)
{
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? findTrackSize(file, 0, file.size(), 0) : QSize();
}

MediaPreparer::MediaPreparer(const QString &outboxDir, QObject *parent)
    : QObject(parent), m_outboxDir(outboxDir)
{
}

void MediaPreparer::prepare(const QString &requestId, const QString &path, bool sendAsFile)
{
    QThreadPool::globalInstance()->start(new PrepareTask(this, m_outboxDir, requestId, path, sendAsFile));
}

bool MediaPreparer::makeOutbox(const QString &outboxDir)
{
    return QDir().mkpath(outboxDir)
        && QFile::setPermissions(outboxDir, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
}

QString MediaPreparer::capturePath(const QString &prefix, const QString &suffix) const
{
    if (!makeOutbox(m_outboxDir)) {
        return QString();
    }
    const QDir dir(m_outboxDir);
    const QString stem = prefix + QLatin1Char('_') + QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd_hhmmss"));
    QString path = dir.filePath(stem + QLatin1Char('.') + suffix);
    for (int i = 2; QFileInfo::exists(path); i++) {
        path = dir.filePath(stem + QLatin1Char('_') + QString::number(i) + QLatin1Char('.') + suffix);
    }
    return path;
}

QVariantMap MediaPreparer::prepareFile(const QString &outboxDir, const QString &path, bool sendAsFile,
                                       QString *error)
{
    const QFileInfo info(path);
    if (!info.isFile() || !info.isReadable()) {
        *error = QStringLiteral("Can't read %1").arg(path);
        return QVariantMap();
    }
    const QString mediaType = QMimeDatabase().mimeTypeForFile(info).name();
    QVariantMap file;
    file.insert(QStringLiteral("path"), info.absoluteFilePath());
    file.insert(QStringLiteral("mediaType"), mediaType);
    file.insert(QStringLiteral("fileName"), info.fileName());
    file.insert(QStringLiteral("sendAsFile"), sendAsFile);

    const bool resizable = mediaType == QLatin1String("image/jpeg") || mediaType == QLatin1String("image/png");
    const bool keptAsIs = mediaType == QLatin1String("image/gif") || mediaType == QLatin1String("image/webp");
    const bool video = mediaType.startsWith(QLatin1String("video/"));
    if (sendAsFile || (!resizable && !keptAsIs && !video)) {
        return file;
    }
    if (!makeOutbox(outboxDir)) {
        *error = QStringLiteral("Can't create %1").arg(outboxDir);
        return QVariantMap();
    }

    if (video) {
        // Like Desktop (MediaMessage.svelte): the video's size, a JPEG thumbnail of it (#131). Without
        // a frame the video still goes, without a thumbnail, as before; the backend decides whether it can be a video
        // message.
        const QImage frame = videoFrame(outboxDir, info.absoluteFilePath());
        if (frame.isNull()) {
            return file;
        }
        const QString thumbnailPath = write(outboxDir, fit(frame, ThumbnailMaxSize), "JPG", ThumbnailQuality, error);
        if (thumbnailPath.isEmpty()) {
            return QVariantMap();
        }
        // The frame is turned the way the video plays; the track header has the real size, before any rotation.
        QSize size = frame.size();
        const QSize track = videoTrackSize(info.absoluteFilePath());
        if (track.isValid()) {
            const int longSide = qMax(track.width(), track.height());
            size.scale(longSide, longSide, Qt::KeepAspectRatio);
        }
        file.insert(QStringLiteral("width"), size.width());
        file.insert(QStringLiteral("height"), size.height());
        file.insert(QStringLiteral("thumbnailPath"), thumbnailPath);
        file.insert(QStringLiteral("thumbnailMediaType"), QStringLiteral("image/jpeg"));
        return file;
    }

    QImageReader reader(path);
    reader.setAutoTransform(true);
    const QImage image = reader.read();
    if (image.isNull()) {
        // Qt can't decode it here (e.g. no WebP plugin): send it as a file instead of an image without a size.
        file.insert(QStringLiteral("sendAsFile"), true);
        return file;
    }

    const bool png = mediaType == QLatin1String("image/png");
    QImage sent = image;
    if (resizable) {
        sent = fit(image, ImageMaxSize);
        const QString sentPath = write(outboxDir, sent, png ? "PNG" : "JPG", ImageQuality, error);
        if (sentPath.isEmpty()) {
            return QVariantMap();
        }
        file.insert(QStringLiteral("path"), sentPath);
    }
    file.insert(QStringLiteral("width"), sent.width());
    file.insert(QStringLiteral("height"), sent.height());

    const QString thumbnailPath = write(outboxDir, fit(image, ThumbnailMaxSize), png ? "PNG" : "JPG",
                                        ThumbnailQuality, error);
    if (thumbnailPath.isEmpty()) {
        return QVariantMap();
    }
    file.insert(QStringLiteral("thumbnailPath"), thumbnailPath);
    file.insert(QStringLiteral("thumbnailMediaType"), png ? QStringLiteral("image/png") : QStringLiteral("image/jpeg"));
    return file;
}
