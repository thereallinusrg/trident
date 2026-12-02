// SPDX-License-Identifier: AGPL-3.0-only
#include "mediafetcher.h"

#include <QDesktopServices>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QPointer>
#include <QStandardPaths>
#include <QUrl>
#include <QtDebug>

#include "rpcclient.h"

namespace {

QString key(const QString &conversationId, const QString &messageId, const QString &part)
{
    return conversationId + QLatin1Char('/') + messageId + QLatin1Char('/') + part;
}

// `name` in `dir`, or "name (2).ext" etc. if that exists. Strips any directory from `name`.
QString freePath(const QDir &dir, const QString &name)
{
    const QFileInfo info(QFileInfo(name).fileName().isEmpty() ? QStringLiteral("file") : QFileInfo(name).fileName());
    const QString base = info.completeBaseName();
    const QString suffix = info.suffix().isEmpty() ? QString() : QLatin1Char('.') + info.suffix();
    QString path = dir.filePath(info.fileName());
    for (int i = 2; QFileInfo::exists(path); i++) {
        path = dir.filePath(QStringLiteral("%1 (%2)%3").arg(base).arg(i).arg(suffix));
    }
    return path;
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
        for (const Save &save : m_saves) {
            emit saveFailed(save.fileName);
        }
        m_saves.clear();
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

void MediaFetcher::save(const QString &conversationId, const QString &messageId, const QString &fileName, bool open)
{
    const QString k = key(conversationId, messageId, QStringLiteral("file"));
    m_saves.append(Save{k, fileName, open});
    const auto entry = m_entries.constFind(k);
    if (entry == m_entries.constEnd() || entry->state == Failed) {
        fetch(conversationId, messageId, QStringLiteral("file"));
        if (!m_entries.contains(k)) { // not connected
            m_saves.removeLast();
            emit saveFailed(fileName);
        }
        return;
    }
    finishSaves();
}

void MediaFetcher::finishSaves()
{
    for (int i = 0; i < m_saves.size();) {
        const Save save = m_saves.at(i);
        const Entry entry = m_entries.value(save.key, Entry{Failed, QString()});
        if (entry.state == Pending) {
            i++;
            continue;
        }
        m_saves.remove(i);
        const QDir downloads(QStandardPaths::writableLocation(QStandardPaths::DownloadLocation));
        const QString path = freePath(downloads, save.fileName);
        if (entry.state == Failed || !downloads.mkpath(QStringLiteral(".")) || !QFile::copy(entry.path, path)) {
            qWarning() << "Saving" << save.key << "to" << path << "failed";
            if (entry.state == Ready && !QFileInfo::exists(entry.path)) {
                m_entries.remove(save.key); // evicted from the backend's cache: the next save fetches it again
            }
            emit saveFailed(save.fileName);
            continue;
        }
        emit saved(path);
        if (save.open) {
            QDesktopServices::openUrl(QUrl::fromLocalFile(path));
        }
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
        self->finishSaves();
    });
}

void MediaFetcher::bump()
{
    m_revision++;
    emit revisionChanged();
}
