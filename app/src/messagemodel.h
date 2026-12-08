// SPDX-License-Identifier: AGPL-3.0-only
// The messages of one open conversation (RPC `Message`, backend/rpc-schema/v1.md), oldest first, one per chat page
// (#60). It owns conversations.open/close, loads messages.page and follows messages.events and messages.removed; a
// restarted backend gets the conversation opened again.
// Actions that can fail are methods here, not JS callbacks in the page: an RPC answer that arrives after the page is
// gone then finds no page to call into (PLAN §6), and errors still come back as signals.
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

public:
    explicit MessageModel(QObject *parent = nullptr);
    ~MessageModel() override;

    QObject *client() const;
    void setClient(QObject *client);
    QString conversationId() const;
    void setConversationId(const QString &conversationId);

    int rowCount(const QModelIndex &parent = QModelIndex()) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    void classBegin() override;
    void componentComplete() override;

    // The row's roles by name, like ListModel.get(); an empty map if out of range.
    Q_INVOKABLE QVariantMap get(int row) const;
    // The row of a message, or -1.
    Q_INVOKABLE int indexOf(const QString &messageId) const;

    // messages.sendText; `sendFailed` on error.
    Q_INVOKABLE void sendText(const QString &text, const QString &quotedMessageId);
    // messages.edit; `editFailed` on error.
    Q_INVOKABLE void edit(const QString &messageId, const QString &text);
    // messages.react / messages.delete; `failed` on error.
    Q_INVOKABLE void react(const QString &messageId, const QString &emoji, bool withdraw);
    Q_INVOKABLE void deleteMessage(const QString &messageId, bool forEveryone);
    // messages.sendFiles with prepared files; `filesSent` either way ("" or the error).
    Q_INVOKABLE void sendFiles(const QVariantList &files);

    // What the RPC wiring calls; public for the tests. `ownIdentity` decides "You" and own reactions.
    void reset(const QVariantList &messages, const QString &ownIdentity);
    // Adds or replaces a message; true if it was new.
    bool update(const QVariantMap &message, const QString &ownIdentity);
    void remove(const QString &messageId);

    // One row's roles from an RPC `Message`.
    static QVariantMap item(const QVariantMap &message, const QString &ownIdentity);

signals:
    void clientChanged();
    void conversationIdChanged();
    void countChanged();
    // After loading: the view should show the newest message.
    void loaded();
    // A new message was added at the end.
    void appended();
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
    void call(const QString &method, QVariantMap params,
              const std::function<void(const QString &error)> &done = nullptr);

    QPointer<RpcClient> m_client;
    QString m_conversationId;
    bool m_complete;
    bool m_open;
    QVector<QVariantMap> m_items;
};
