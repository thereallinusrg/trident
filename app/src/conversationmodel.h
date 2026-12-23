// SPDX-License-Identifier: AGPL-3.0-only
// Every conversation (RPC `Conversation`, backend/rpc-schema/v1.md), in Desktop's order: pinned first, then newest
// first (conversationCompareFn). One instance for the app: filled from conversations.list once the backend is
// ready, kept up to date by conversations.events, emptied when the backend goes away (#60).
// ConversationFilter shows the part a view needs (chats, archived, search, the cover).
#pragma once

#include <QAbstractListModel>
#include <QPointer>
#include <QSortFilterProxyModel>
#include <QVariantMap>
#include <QVector>

class RpcClient;

class ConversationModel : public QAbstractListModel
{
    Q_OBJECT
    Q_PROPERTY(int count READ rowCount NOTIFY countChanged)
    // Over all conversations, archived ones included (the cover's number).
    Q_PROPERTY(int unreadCount READ unreadCount NOTIFY unreadCountChanged)
    // Archived conversations that had a message: what the chat list's "Archived chats (n)" counts.
    Q_PROPERTY(int archivedCount READ archivedCount NOTIFY archivedCountChanged)

public:
    enum Role {
        IdRole = Qt::UserRole + 1,
        TypeRole,
        NameRole, // the name, else the identity
        IdentityRole,
        UnreadCountRole,
        AvatarColorRole,
        AvatarInitialsRole,
        AvatarPathRole,
        LastUpdateRole, // ISO timestamp, "" if the conversation never had a message
        ListedRole,     // has a lastUpdate: Desktop doesn't list a conversation that never had a message
        PinnedRole,
        ArchivedRole,
        PrivateRole,
        SectionRole,     // "pinned", else the local midnight of lastUpdate as ISO timestamp (Whisperfish's sections)
        LastMessageRole, // the RPC `Message`, or an empty map
    };

    explicit ConversationModel(RpcClient *rpc = nullptr, QObject *parent = nullptr);

    int rowCount(const QModelIndex &parent = QModelIndex()) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    int unreadCount() const;
    int archivedCount() const;

    // The RPC `Conversation`, or an empty map if there is none (yet).
    Q_INVOKABLE QVariantMap get(const QString &conversationId) const;
    // Drops a conversation the app deleted (groups.delete, groups.disband/leave with delete): there is no event
    // for that.
    Q_INVOKABLE void remove(const QString &conversationId);
    // conversations.setVisibility; `failed` on error.
    Q_INVOKABLE void setVisibility(const QString &conversationId, const QString &visibility);
    // conversations.empty / conversations.delete (Desktop's "Empty chat" / "Delete chat", this device only); `failed` on
    // error. The changes come as messages.removed and conversations.events.
    Q_INVOKABLE void empty(const QString &conversationId);
    Q_INVOKABLE void deleteConversation(const QString &conversationId);

    // What the RPC wiring calls; public for the tests.
    void reset(const QVariantList &conversations);
    void update(const QVariantMap &conversation);
    void clear();

signals:
    void countChanged();
    void unreadCountChanged();
    void archivedCountChanged();
    // A conversation was added or changed; get() has the new one.
    void conversationChanged(const QString &conversationId);
    void failed(const QString &message);

private:
    void load();
    // Calls a conversations.* method for one conversation; `failed` on error.
    void callFor(const QString &method, const QString &conversationId, QVariantMap params = QVariantMap());
    int indexOf(const QString &conversationId) const;
    int insertionIndex(const QVariantMap &conversation) const;
    void updateTotals();

    QPointer<RpcClient> m_rpc;
    QVector<QVariantMap> m_conversations;
    int m_unreadCount;
    int m_archivedCount;
};

class ConversationFilter : public QSortFilterProxyModel
{
    Q_OBJECT
    Q_PROPERTY(QObject *source READ source WRITE setSource NOTIFY sourceChanged)
    // Archived conversations instead of the others.
    Q_PROPERTY(bool archived READ archived WRITE setArchived NOTIFY archivedChanged)
    // Name or identity contains it, ignoring case.
    Q_PROPERTY(QString query READ query WRITE setQuery NOTIFY queryChanged)
    // Newest first, pinned or not (the cover); else the source's order.
    Q_PROPERTY(bool byTime READ byTime WRITE setByTime NOTIFY byTimeChanged)
    Q_PROPERTY(int count READ count NOTIFY countChanged)

public:
    explicit ConversationFilter(QObject *parent = nullptr);

    QObject *source() const;
    void setSource(QObject *source);
    bool archived() const;
    void setArchived(bool archived);
    QString query() const;
    void setQuery(const QString &query);
    bool byTime() const;
    void setByTime(bool byTime);
    int count() const;

signals:
    void sourceChanged();
    void archivedChanged();
    void queryChanged();
    void byTimeChanged();
    void countChanged();

protected:
    bool filterAcceptsRow(int sourceRow, const QModelIndex &sourceParent) const override;
    bool lessThan(const QModelIndex &left, const QModelIndex &right) const override;

private:
    bool m_archived;
    QString m_query;
    bool m_byTime;
};
