// SPDX-License-Identifier: AGPL-3.0-only
// Fetches message media (`media.fetch`) for QML. Delegates bind to path() and `revision` instead of passing callbacks,
// because a callback into a delegate that was destroyed meanwhile can bring the app down (docs/decisions/0006).
#pragma once

#include <QHash>
#include <QObject>
#include <QString>
#include <QVector>

class RpcClient;

class MediaFetcher : public QObject
{
    Q_OBJECT
    // Bumped whenever a fetch finishes or the cache is dropped; bindings that call path() should depend on it.
    Q_PROPERTY(int revision READ revision NOTIFY revisionChanged)

public:
    explicit MediaFetcher(RpcClient *rpc, QObject *parent = nullptr);

    int revision() const;

    // The local path of a message's `part` ("thumbnail" or "file"), or "" while it is fetched or if that failed.
    // Starts the fetch on first use.
    Q_INVOKABLE QString path(const QString &conversationId, const QString &messageId, const QString &part);
    Q_INVOKABLE bool failed(const QString &conversationId, const QString &messageId, const QString &part) const;
    // Fetch again, e.g. after a failed download or when the cached file is gone.
    Q_INVOKABLE void retry(const QString &conversationId, const QString &messageId, const QString &part);
    // Copy a message's file to Downloads as `fileName` (fetching it first if needed), and open it if `open`.
    // Whisperfish: "Export file" (ViewFilePage.qml). Other apps can't read our cache, but they can read Downloads.
    Q_INVOKABLE void save(const QString &conversationId, const QString &messageId, const QString &fileName, bool open);

signals:
    void revisionChanged();
    void saved(const QString &path);
    void saveFailed(const QString &fileName);

private:
    enum State { Pending, Ready, Failed };
    struct Entry {
        State state;
        QString path;
    };

    struct Save {
        QString key;
        QString fileName;
        bool open;
    };

    void fetch(const QString &conversationId, const QString &messageId, const QString &part);
    void bump();
    void finishSaves();

    RpcClient *m_rpc;
    QHash<QString, Entry> m_entries;
    QVector<Save> m_saves;
    int m_revision;
};
