// SPDX-License-Identifier: AGPL-3.0-only
// Fetches message media (`media.fetch`) for QML. Delegates bind to path() and `revision` instead of passing callbacks,
// because a callback into a delegate that was destroyed meanwhile can bring the app down (PLAN §6).
#pragma once

#include <QHash>
#include <QObject>
#include <QString>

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

signals:
    void revisionChanged();

private:
    enum State { Pending, Ready, Failed };
    struct Entry {
        State state;
        QString path;
    };

    void fetch(const QString &conversationId, const QString &messageId, const QString &part);
    void bump();

    RpcClient *m_rpc;
    QHash<QString, Entry> m_entries;
    int m_revision;
};
