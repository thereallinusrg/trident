// SPDX-License-Identifier: AGPL-3.0-only
// Prepares picked files for messages.sendFiles the way Desktop's media dialog does
// (ud/app/ui/modal/media-message/index.ts): JPEG and PNG images upright and at most 2000 px at quality 0.85, GIF and
// WebP untouched, a thumbnail of at most 512 px (JPEG at 0.8, PNG for PNGs). Re-encoding also drops EXIF (location).
// Videos get a JPEG thumbnail of a frame from Sailfish's video thumbnailer.
// Work runs on the global thread pool; results go to <cache>/outbox/, which the backend empties.
#pragma once

#include <QObject>
#include <QSize>
#include <QString>
#include <QVariantMap>

class MediaPreparer : public QObject
{
    Q_OBJECT

public:
    explicit MediaPreparer(const QString &outboxDir, QObject *parent = nullptr);

    // `sendAsFile`: send unchanged as a file. Emits prepared(requestId, file) with a SendFile (rpc-schema/v1.md)
    // without caption, or failed(requestId, message).
    Q_INVOKABLE void prepare(const QString &requestId, const QString &path, bool sendAsFile);

    // The work itself; public for the runnable.
    static QVariantMap prepareFile(const QString &outboxDir, const QString &path, bool sendAsFile, QString *error);
    // The size in an MP4 or QuickTime file's first video track header (tkhd), before rotation, or an invalid size.
    static QSize videoTrackSize(const QString &path);

signals:
    void prepared(const QString &requestId, const QVariantMap &file);
    void failed(const QString &requestId, const QString &message);

private:
    QString m_outboxDir;
};
