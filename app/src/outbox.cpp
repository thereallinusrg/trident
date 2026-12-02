// SPDX-License-Identifier: AGPL-3.0-only
#include "outbox.h"

#include <QDebug>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QFutureWatcher>
#include <QImage>
#include <QImageReader>
#include <QImageWriter>
#include <QMimeDatabase>
#include <QPointer>
#include <QUuid>
#include <QVariantList>
#include <QVariantMap>
#include <QtConcurrent>

#include "rpcclient.h"

namespace {

// Desktop's resizeImage and generateThumbnail (`ud/app/ui/modal/media-message/index.ts`), CSP_THUMBNAIL_MAX_SIZE and
// CSP_THUMBNAIL_QUALITY (`ud/common/network/protocol/constants.ts`).
const int ImageSize = 2000;
const int ImageQuality = 85;
const int ThumbnailSize = 512;
const int ThumbnailQuality = 80;

struct Prepared {
    bool ok;
    QVariantMap file; // a SendFile (rpc-schema/v1.md)
};

QString write(const QImage &image, const QString &dir, const char *format, int quality)
{
    const QString path = QDir(dir).filePath(QUuid::createUuid().toString().mid(1, 36) + QLatin1Char('.')
                                            + QLatin1String(format));
    QImageWriter writer(path, format);
    writer.setQuality(quality);
    if (!writer.write(image)) {
        qWarning() << "Outbox: writing" << path << "failed:" << writer.errorString();
        QFile::remove(path);
        return QString();
    }
    QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return path;
}

QImage fit(const QImage &image, int size)
{
    return image.width() > size || image.height() > size
               ? image.scaled(size, size, Qt::KeepAspectRatio, Qt::SmoothTransformation)
               : image;
}

Prepared prepareImage(const QString &source, const QString &dir)
{
    QImageReader reader(source);
    reader.setAutoTransform(true); // EXIF orientation
    const QByteArray format = reader.format();
    QImage image = reader.read();
    if (image.isNull()) {
        qWarning() << "Outbox: reading" << source << "failed:" << reader.errorString();
        return Prepared{false, QVariantMap()};
    }
    const QString baseName = QFileInfo(source).completeBaseName();
    QVariantMap file;
    // Desktop doesn't resize GIF and WebP (animations); PNG stays PNG, everything else becomes JPEG.
    const bool keep = format == "gif" || format == "webp";
    const bool png = format == "png";
    if (keep) {
        file.insert(QStringLiteral("path"), source);
        file.insert(QStringLiteral("mediaType"), QStringLiteral("image/") + QString::fromLatin1(format));
        file.insert(QStringLiteral("fileName"), QFileInfo(source).fileName());
    } else {
        image = fit(image, ImageSize);
        const QString path = write(image, dir, png ? "png" : "jpg", ImageQuality);
        if (path.isEmpty()) {
            return Prepared{false, QVariantMap()};
        }
        file.insert(QStringLiteral("path"), path);
        file.insert(QStringLiteral("mediaType"), png ? QStringLiteral("image/png") : QStringLiteral("image/jpeg"));
        file.insert(QStringLiteral("fileName"), baseName + (png ? QStringLiteral(".png") : QStringLiteral(".jpg")));
    }
    file.insert(QStringLiteral("width"), image.width());
    file.insert(QStringLiteral("height"), image.height());
    // getThumbnailMediaType: PNG for PNGs, else JPEG (the first frame of a GIF).
    const QString thumbnail = write(fit(image, ThumbnailSize), dir, png ? "png" : "jpg", ThumbnailQuality);
    if (!thumbnail.isEmpty()) {
        file.insert(QStringLiteral("thumbnailPath"), thumbnail);
        file.insert(QStringLiteral("thumbnailMediaType"),
                    png ? QStringLiteral("image/png") : QStringLiteral("image/jpeg"));
    }
    return Prepared{true, file};
}

// Sent as it is: a file message, or a GIF/WebP image message. The backend doesn't delete it (not in the outbox).
Prepared prepareFile(const QString &source, const QString &mimeType)
{
    QVariantMap file;
    file.insert(QStringLiteral("path"), source);
    file.insert(QStringLiteral("mediaType"),
                mimeType.isEmpty() ? QMimeDatabase().mimeTypeForFile(source).name() : mimeType);
    file.insert(QStringLiteral("fileName"), QFileInfo(source).fileName());
    file.insert(QStringLiteral("sendAsFile"), true);
    return Prepared{QFileInfo(source).isReadable(), file};
}

Prepared prepare(const QString &source, const QString &mimeType, const QString &dir)
{
    if (mimeType.startsWith(QLatin1String("image/")) || mimeType.isEmpty()) {
        const Prepared image = prepareImage(source, dir);
        if (image.ok) {
            return image;
        }
    }
    return prepareFile(source, mimeType);
}

void removePrepared(const QList<Prepared> &prepared, const QString &dir)
{
    for (const Prepared &item : prepared) {
        for (const char *key : {"path", "thumbnailPath"}) {
            const QString path = item.file.value(QLatin1String(key)).toString();
            if (path.startsWith(dir + QLatin1Char('/'))) {
                QFile::remove(path);
            }
        }
    }
}

} // namespace

Outbox::Outbox(RpcClient *rpc, const QString &dir, QObject *parent)
    : QObject(parent), m_rpc(rpc), m_dir(dir), m_busy(0)
{
    // Left over from a send that never reached the backend.
    QDir(m_dir).removeRecursively();
    QDir().mkpath(m_dir);
    QFile::setPermissions(m_dir, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
}

int Outbox::busy() const
{
    return m_busy;
}

void Outbox::send(const QString &conversationId, const QVariantList &items, const QString &caption)
{
    if (items.isEmpty()) {
        return;
    }
    m_busy++;
    emit busyChanged();
    const QString dir = m_dir;
    auto *watcher = new QFutureWatcher<QList<Prepared>>(this);
    connect(watcher, &QFutureWatcher<QList<Prepared>>::finished, this, [this, watcher, conversationId, caption]() {
        const QList<Prepared> prepared = watcher->result();
        watcher->deleteLater();
        QVariantList files;
        for (const Prepared &item : prepared) {
            if (!item.ok) {
                removePrepared(prepared, m_dir);
                finish(conversationId, false);
                return;
            }
            QVariantMap file = item.file;
            if (files.isEmpty() && !caption.trimmed().isEmpty()) {
                file.insert(QStringLiteral("caption"), caption);
            }
            files.append(file);
        }
        if (!m_rpc->isConnected()) {
            removePrepared(prepared, m_dir);
            finish(conversationId, false);
            return;
        }
        QVariantMap params;
        params.insert(QStringLiteral("conversationId"), conversationId);
        params.insert(QStringLiteral("files"), files);
        QPointer<Outbox> self(this);
        // The backend deletes the prepared copies, sent or not.
        m_rpc->call(QStringLiteral("messages.sendFiles"), params,
                    [self, conversationId](const QVariant &error, const QVariant &) {
            if (!error.isNull()) {
                qWarning() << "messages.sendFiles failed:" << error.toMap().value(QStringLiteral("message")).toString();
            }
            if (self) {
                self->finish(conversationId, error.isNull());
            }
        });
    });
    watcher->setFuture(QtConcurrent::run([items, dir]() {
        QList<Prepared> prepared;
        for (const QVariant &item : items) {
            const QVariantMap map = item.toMap();
            prepared.append(prepare(map.value(QStringLiteral("filePath")).toString(),
                                    map.value(QStringLiteral("mimeType")).toString(), dir));
            if (!prepared.last().ok) {
                break;
            }
        }
        return prepared;
    }));
}

void Outbox::finish(const QString &conversationId, bool ok)
{
    m_busy--;
    emit busyChanged();
    if (!ok) {
        emit failed(conversationId);
    }
}
