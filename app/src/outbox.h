// SPDX-License-Identifier: AGPL-3.0-only
// Sends images and files (`messages.sendFiles`). Prepares images first, off the UI thread, as Desktop's UI does
// before sending (`ud/app/ui/modal/media-message/index.ts`): scaled to at most 2000 px at quality 0.85 and turned upright, which also
// drops EXIF; GIF and WebP unchanged; a thumbnail of at most 512 px. The prepared copies go to the outbox directory,
// which the backend empties after sending. Everything else, and images Qt can't read, goes as a file message; so do
// videos and audio until upstream's transcoding is checked under Node (PLAN §4 task 26). Results come back as signals,
// not QML callbacks (see MediaFetcher).
#pragma once

#include <QObject>
#include <QString>
#include <QVariantList>

class RpcClient;

class Outbox : public QObject
{
    Q_OBJECT
    // Sends being prepared or handed to the backend.
    Q_PROPERTY(int busy READ busy NOTIFY busyChanged)

public:
    Outbox(RpcClient *rpc, const QString &dir, QObject *parent = nullptr);

    int busy() const;

    // One message per item ({filePath, mimeType}, as Sailfish pickers give them); `caption` goes with the first.
    Q_INVOKABLE void send(const QString &conversationId, const QVariantList &items, const QString &caption);

signals:
    void busyChanged();
    void failed(const QString &conversationId);

private:
    void finish(const QString &conversationId, bool ok);

    RpcClient *m_rpc;
    QString m_dir;
    int m_busy;
};
