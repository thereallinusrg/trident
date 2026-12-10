// SPDX-License-Identifier: AGPL-3.0-only
#include "mediapreparer.h"

#include <QDir>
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
// so a 1080p phone video comes out at its own size and any other at its aspect ratio.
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

} // namespace

MediaPreparer::MediaPreparer(const QString &outboxDir, QObject *parent)
    : QObject(parent), m_outboxDir(outboxDir)
{
}

void MediaPreparer::prepare(const QString &requestId, const QString &path, bool sendAsFile)
{
    QThreadPool::globalInstance()->start(new PrepareTask(this, m_outboxDir, requestId, path, sendAsFile));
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
    if (!QDir().mkpath(outboxDir)
        || !QFile::setPermissions(outboxDir, QFileDevice::ReadOwner | QFileDevice::WriteOwner
                                                 | QFileDevice::ExeOwner)) {
        *error = QStringLiteral("Can't create %1").arg(outboxDir);
        return QVariantMap();
    }

    if (video) {
        // Like Desktop (MediaMessage.svelte): the frame's size as the video's, a JPEG thumbnail of it (#131). Without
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
        file.insert(QStringLiteral("width"), frame.width());
        file.insert(QStringLiteral("height"), frame.height());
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
