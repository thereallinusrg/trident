// SPDX-License-Identifier: AGPL-3.0-only
// The messages of one open conversation (RPC `Message`, backend/rpc-schema/v1.md), one per chat page (#60). Newest
// first, for a ListView laid out BottomToTop (Whisperfish: MessagesView.qml), so new messages go in at row 0 and older
// pages at the end without moving the view (#61). It owns conversations.open/close, loads messages.page page by page
// (#57) and follows messages.events and messages.removed; a restarted backend gets the conversation opened again.
// Actions that can fail are methods here, not JS callbacks in the page: an RPC answer that arrives after the page is
// gone then finds no page to call into (docs/decisions/0006), and errors still come back as signals.
#pragma once

#include <QAbstractListModel>
#include <QPointer>
#include <QQmlParserStatus>
#include <QVariantMap>
#include <QVector>

#include <functional>

class RpcClient;

class MessageModel : public QAbstractListModel, public QQmlParserStatus
{
    Q_OBJECT
    Q_INTERFACES(QQmlParserStatus)
    Q_PROPERTY(QObject *client READ client WRITE setClient NOTIFY clientChanged)
    Q_PROPERTY(QString conversationId READ conversationId WRITE setConversationId NOTIFY conversationIdChanged)
    Q_PROPERTY(int count READ rowCount NOTIFY countChanged)
    // A messages.page for older messages is running.
    Q_PROPERTY(bool loadingOlder READ loadingOlder NOTIFY loadingOlderChanged)
    // The oldest message of the conversation is loaded.
    Q_PROPERTY(bool atStart READ atStart NOTIFY atStartChanged)

public:
    explicit MessageModel(QObject *parent = nullptr);
    ~MessageModel() override;

    QObject *client() const;
    void setClient(QObject *client);
    QString conversationId() const;
    void setConversationId(const QString &conversationId);
    bool loadingOlder() const;
    bool atStart() const;

    // Messages per messages.page.
    static const int PageSize = 50;
    // loadUntil gives up after this many pages.
    static const int MaxSearchPages = 40;

    int rowCount(const QModelIndex &parent = QModelIndex()) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    void classBegin() override;
    void componentComplete() override;

    // The row's roles by name, like ListModel.get(); an empty map if out of range.
    Q_INVOKABLE QVariantMap get(int row) const;
    // The row of a message, or -1.
    Q_INVOKABLE int indexOf(const QString &messageId) const;
    // The page before the oldest loaded message, added at the end.
    Q_INVOKABLE void loadOlder();
    // Loads older pages until `messageId` is there (a quote further back); then `targetLoaded`. Gives up after
    // MaxSearchPages pages or at the start, with `targetLoaded(-1)`.
    Q_INVOKABLE void loadUntil(const QString &messageId);

    // messages.sendText; `sendFailed` on error.
    Q_INVOKABLE void sendText(const QString &text, const QString &quotedMessageId);
    // messages.edit; `editFailed` on error.
    Q_INVOKABLE void edit(const QString &messageId, const QString &text);
    // messages.react / messages.delete; `failed` on error.
    Q_INVOKABLE void react(const QString &messageId, const QString &emoji, bool withdraw);
    Q_INVOKABLE void deleteMessage(const QString &messageId, bool forEveryone);
    // messages.sendFiles with prepared files; `filesSent` either way ("" or the error).
    Q_INVOKABLE void sendFiles(const QVariantList &files);

    // What the RPC wiring calls; public for the tests. `ownIdentity` decides "You" and own reactions. Lists are
    // messages.page results: oldest first, at most PageSize; a shorter one means there is nothing older.
    void reset(const QVariantList &messages, const QString &ownIdentity);
    void appendOlder(const QVariantList &messages, const QString &ownIdentity);
    // Adds a new message at row 0 or replaces a loaded one; true if it was new.
    bool update(const QVariantMap &message, const QString &ownIdentity);
    void remove(const QString &messageId);

    // One row's roles from an RPC `Message`.
    static QVariantMap item(const QVariantMap &message, const QString &ownIdentity);

signals:
    void clientChanged();
    void conversationIdChanged();
    void countChanged();
    void loadingOlderChanged();
    void atStartChanged();
    // A new message was added at row 0.
    void appended(bool outbound);
    // loadUntil's message is at `row`, or -1 if it wasn't found.
    void targetLoaded(int row);
    // An inbound message arrived or changed while the conversation is open.
    void received();
    void removed(const QString &messageId);
    void sendFailed(const QString &text, const QString &quotedMessageId, const QString &message);
    void editFailed(const QString &messageId, const QString &text, const QString &message);
    void filesSent(const QString &error);
    void failed(const QString &message);

private:
    void open();
    void close();
    QString ownIdentity() const;
    void setLoadingOlder(bool loading);
    void setAtStart(bool atStart);
    void continueSearch();
    void call(const QString &method, QVariantMap params,
              const std::function<void(const QString &error)> &done = nullptr);

    QPointer<RpcClient> m_client;
    QString m_conversationId;
    bool m_complete;
    bool m_open;
    bool m_loadingOlder;
    bool m_atStart;
    QString m_target;
    int m_searchPages;
    // Newest first.
    QVector<QVariantMap> m_items;
};
