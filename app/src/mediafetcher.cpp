// SPDX-License-Identifier: AGPL-3.0-only
#include "mediafetcher.h"

#include <QPointer>
#include <QtDebug>

#include "rpcclient.h"

namespace {

QString key(const QString &conversationId, const QString &messageId, const QString &part)
{
    return conversationId + QLatin1Char('/') + messageId + QLatin1Char('/') + part;
}

} // namespace

MediaFetcher::MediaFetcher(RpcClient *rpc, QObject *parent)
    : QObject(parent), m_rpc(rpc), m_revision(0)
{
    // A new backend starts with an empty cache, so the paths we know are gone.
    connect(rpc, &RpcClient::connectedChanged, this, [this]() {
        if (!m_entries.isEmpty()) {
            m_entries.clear();
            bump();
        }
    });
}

int MediaFetcher::revision() const
{
    return m_revision;
}

QString MediaFetcher::path(const QString &conversationId, const QString &messageId, const QString &part)
{
    const auto entry = m_entries.constFind(key(conversationId, messageId, part));
    if (entry == m_entries.constEnd()) {
        fetch(conversationId, messageId, part);
        return QString();
    }
    return entry->path;
}

bool MediaFetcher::failed(const QString &conversationId, const QString &messageId, const QString &part) const
{
    const auto entry = m_entries.constFind(key(conversationId, messageId, part));
    return entry != m_entries.constEnd() && entry->state == Failed;
}

void MediaFetcher::retry(const QString &conversationId, const QString &messageId, const QString &part)
{
    const auto entry = m_entries.constFind(key(conversationId, messageId, part));
    if (entry != m_entries.constEnd() && entry->state != Pending) {
        fetch(conversationId, messageId, part);
        bump();
    }
}

void MediaFetcher::fetch(const QString &conversationId, const QString &messageId, const QString &part)
{
    if (!m_rpc->isConnected()) {
        return;
    }
    const QString k = key(conversationId, messageId, part);
    m_entries.insert(k, Entry{Pending, QString()});
    QVariantMap params;
    params.insert(QStringLiteral("conversationId"), conversationId);
    params.insert(QStringLiteral("messageId"), messageId);
    params.insert(QStringLiteral("part"), part);
    QPointer<MediaFetcher> self(this);
    m_rpc->call(QStringLiteral("media.fetch"), params, [self, k](const QVariant &error, const QVariant &result) {
        // Dropped meanwhile (disconnect) or the app is shutting down.
        if (!self || !self->m_entries.contains(k)) {
            return;
        }
        if (error.isNull()) {
            self->m_entries.insert(k, Entry{Ready, result.toMap().value(QStringLiteral("path")).toString()});
        } else {
            qWarning() << "media.fetch failed for" << k << error.toMap().value(QStringLiteral("message")).toString();
            self->m_entries.insert(k, Entry{Failed, QString()});
        }
        self->bump();
    });
}

void MediaFetcher::bump()
{
    m_revision++;
    emit revisionChanged();
}
