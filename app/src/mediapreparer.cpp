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
    if (sendAsFile || (!resizable && !keptAsIs)) {
        return file;
    }
    if (!QDir().mkpath(outboxDir)
        || !QFile::setPermissions(outboxDir, QFileDevice::ReadOwner | QFileDevice::WriteOwner
                                                 | QFileDevice::ExeOwner)) {
        *error = QStringLiteral("Can't create %1").arg(outboxDir);
        return QVariantMap();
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
