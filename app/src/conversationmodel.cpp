// SPDX-License-Identifier: AGPL-3.0-only
#include "conversationmodel.h"

#include "rpcclient.h"

#include <QDateTime>
#include <QtDebug>

namespace {

QString str(const QVariantMap &map, const char *key)
{
    return map.value(QLatin1String(key)).toString();
}

QString visibility(const QVariantMap &conversation)
{
    return str(conversation, "visibility");
}

// Desktop's conversationCompareFn: pinned first, then by last update. ISO timestamps sort as strings; a conversation
// without one goes last.
QString sortKey(const QVariantMap &conversation)
{
    return (visibility(conversation) == QLatin1String("pinned") ? QStringLiteral("1") : QStringLiteral("0"))
           + str(conversation, "lastUpdate");
}

QString localMidnight(const QString &iso)
{
    const QDateTime time = QDateTime::fromString(iso, Qt::ISODate);
    if (!time.isValid()) {
        return QString();
    }
    return QDateTime(time.toLocalTime().date(), QTime(0, 0), Qt::LocalTime).toUTC().toString(Qt::ISODate);
}

} // namespace

ConversationModel::ConversationModel(RpcClient *rpc, QObject *parent)
    : QAbstractListModel(parent)
    , m_rpc(rpc)
    , m_unreadCount(0)
    , m_archivedCount(0)
{
    connect(this, &QAbstractItemModel::rowsInserted, this, &ConversationModel::countChanged);
    connect(this, &QAbstractItemModel::rowsRemoved, this, &ConversationModel::countChanged);
    connect(this, &QAbstractItemModel::modelReset, this, &ConversationModel::countChanged);
    if (rpc == nullptr) {
        return;
    }
    // Once per connection: the list needs a ready backend, and a restarted one may have other data.
    connect(rpc, &RpcClient::stateChanged, this, &ConversationModel::load);
    connect(rpc, &RpcClient::notification, this, [this](const QString &method, const QVariantMap &params) {
        if (method == QLatin1String("conversations.events")) {
            update(params.value(QStringLiteral("conversation")).toMap());
        }
    });
    load();
}

void ConversationModel::load()
{
    if (m_rpc.isNull() || str(m_rpc->state(), "state") != QLatin1String("ready")) {
        clear();
        return;
    }
    QPointer<ConversationModel> self(this);
    m_rpc->call(QStringLiteral("conversations.list"), QVariantMap(),
                [self](const QVariant &error, const QVariant &result) {
                    if (self.isNull()) {
                        return;
                    }
                    if (!error.isNull()) {
                        qWarning() << "conversations.list failed:" << error.toMap().value(QStringLiteral("message"));
                        return;
                    }
                    self->reset(result.toList());
                });
}

int ConversationModel::rowCount(const QModelIndex &parent) const
{
    return parent.isValid() ? 0 : m_conversations.size();
}

QVariant ConversationModel::data(const QModelIndex &index, int role) const
{
    if (!index.isValid() || index.row() >= m_conversations.size()) {
        return QVariant();
    }
    const QVariantMap &conversation = m_conversations.at(index.row());
    const QVariantMap avatar = conversation.value(QStringLiteral("avatar")).toMap();
    switch (role) {
    case IdRole:
        return str(conversation, "id");
    case TypeRole:
        return str(conversation, "type");
    case NameRole: {
        const QString name = str(conversation, "name");
        return name.isEmpty() ? str(conversation, "identity") : name;
    }
    case IdentityRole:
        return str(conversation, "identity");
    case UnreadCountRole:
        return conversation.value(QStringLiteral("unreadCount")).toInt();
    case AvatarColorRole:
        return str(avatar, "color");
    case AvatarInitialsRole:
        return str(avatar, "initials");
    case AvatarPathRole:
        return str(avatar, "path");
    case LastUpdateRole:
        return str(conversation, "lastUpdate");
    case ListedRole:
        return !str(conversation, "lastUpdate").isEmpty();
    case PinnedRole:
        return visibility(conversation) == QLatin1String("pinned");
    case ArchivedRole:
        return visibility(conversation) == QLatin1String("archived");
    case PrivateRole:
        return conversation.value(QStringLiteral("private")).toBool();
    case SectionRole:
        return visibility(conversation) == QLatin1String("pinned") ? QStringLiteral("pinned")
                                                                   : localMidnight(str(conversation, "lastUpdate"));
    case LastMessageRole:
        return conversation.value(QStringLiteral("lastMessage")).toMap();
    default:
        return QVariant();
    }
}

QHash<int, QByteArray> ConversationModel::roleNames() const
{
    QHash<int, QByteArray> names;
    names.insert(IdRole, "id");
    names.insert(TypeRole, "type");
    names.insert(NameRole, "name");
    names.insert(IdentityRole, "identity");
    names.insert(UnreadCountRole, "unreadCount");
    names.insert(AvatarColorRole, "avatarColor");
    names.insert(AvatarInitialsRole, "avatarInitials");
    names.insert(AvatarPathRole, "avatarPath");
    names.insert(LastUpdateRole, "lastUpdate");
    names.insert(ListedRole, "listed");
    names.insert(PinnedRole, "pinned");
    names.insert(ArchivedRole, "archived");
    names.insert(PrivateRole, "isPrivate");
    names.insert(SectionRole, "section");
    names.insert(LastMessageRole, "lastMessage");
    return names;
}

int ConversationModel::unreadCount() const
{
    return m_unreadCount;
}

int ConversationModel::archivedCount() const
{
    return m_archivedCount;
}

QVariantMap ConversationModel::get(const QString &conversationId) const
{
    const int row = indexOf(conversationId);
    return row < 0 ? QVariantMap() : m_conversations.at(row);
}

void ConversationModel::setVisibility(const QString &conversationId, const QString &visibility)
{
    QVariantMap params;
    params.insert(QStringLiteral("visibility"), visibility);
    callFor(QStringLiteral("conversations.setVisibility"), conversationId, params);
}

void ConversationModel::empty(const QString &conversationId)
{
    callFor(QStringLiteral("conversations.empty"), conversationId);
}

void ConversationModel::deleteConversation(const QString &conversationId)
{
    callFor(QStringLiteral("conversations.delete"), conversationId);
}

void ConversationModel::callFor(const QString &method, const QString &conversationId, QVariantMap params)
{
    if (m_rpc.isNull()) {
        return;
    }
    params.insert(QStringLiteral("conversationId"), conversationId);
    QPointer<ConversationModel> self(this);
    m_rpc->call(method, params, [self, method](const QVariant &error, const QVariant &) {
        if (!self.isNull() && !error.isNull()) {
            qWarning() << method << "failed:" << error.toMap().value(QStringLiteral("message"));
            emit self->failed(RpcClient::describeError(error));
        }
    });
}

void ConversationModel::reset(const QVariantList &conversations)
{
    beginResetModel();
    m_conversations.clear();
    for (const QVariant &conversation : conversations) {
        const QVariantMap map = conversation.toMap();
        m_conversations.insert(insertionIndex(map), map);
    }
    endResetModel();
    updateTotals();
    for (const QVariantMap &conversation : m_conversations) {
        emit conversationChanged(str(conversation, "id"));
    }
}

void ConversationModel::update(const QVariantMap &conversation)
{
    const QString id = str(conversation, "id");
    if (id.isEmpty()) {
        return;
    }
    const int from = indexOf(id);
    if (from < 0) {
        const int at = insertionIndex(conversation);
        beginInsertRows(QModelIndex(), at, at);
        m_conversations.insert(at, conversation);
        endInsertRows();
    } else {
        m_conversations.remove(from);
        const int to = insertionIndex(conversation);
        if (to == from) {
            m_conversations.insert(to, conversation);
            emit dataChanged(index(to), index(to));
        } else {
            // Qt's destination is the row before which it goes, counted before the move.
            m_conversations.insert(from, conversation);
            beginMoveRows(QModelIndex(), from, from, QModelIndex(), to > from ? to + 1 : to);
            m_conversations.remove(from);
            m_conversations.insert(to, conversation);
            endMoveRows();
            emit dataChanged(index(to), index(to));
        }
    }
    updateTotals();
    emit conversationChanged(id);
}

void ConversationModel::remove(const QString &conversationId)
{
    const int row = indexOf(conversationId);
    if (row < 0) {
        return;
    }
    beginRemoveRows(QModelIndex(), row, row);
    m_conversations.remove(row);
    endRemoveRows();
    updateTotals();
    emit conversationChanged(conversationId);
}

void ConversationModel::clear()
{
    if (m_conversations.isEmpty()) {
        return;
    }
    beginResetModel();
    m_conversations.clear();
    endResetModel();
    updateTotals();
}

int ConversationModel::indexOf(const QString &conversationId) const
{
    for (int i = 0; i < m_conversations.size(); i++) {
        if (str(m_conversations.at(i), "id") == conversationId) {
            return i;
        }
    }
    return -1;
}

// After every conversation that sorts before it or the same, so equal keys keep their order.
int ConversationModel::insertionIndex(const QVariantMap &conversation) const
{
    const QString key = sortKey(conversation);
    int at = 0;
    while (at < m_conversations.size() && sortKey(m_conversations.at(at)) >= key) {
        at++;
    }
    return at;
}

void ConversationModel::updateTotals()
{
    int unread = 0;
    int archived = 0;
    for (const QVariantMap &conversation : m_conversations) {
        unread += conversation.value(QStringLiteral("unreadCount")).toInt();
        if (visibility(conversation) == QLatin1String("archived") && !str(conversation, "lastUpdate").isEmpty()) {
            archived++;
        }
    }
    if (unread != m_unreadCount) {
        m_unreadCount = unread;
        emit unreadCountChanged();
    }
    if (archived != m_archivedCount) {
        m_archivedCount = archived;
        emit archivedCountChanged();
    }
}

ConversationFilter::ConversationFilter(QObject *parent)
    : QSortFilterProxyModel(parent)
    , m_archived(false)
    , m_byTime(false)
{
    setDynamicSortFilter(true);
    connect(this, &QAbstractItemModel::rowsInserted, this, &ConversationFilter::countChanged);
    connect(this, &QAbstractItemModel::rowsRemoved, this, &ConversationFilter::countChanged);
    connect(this, &QAbstractItemModel::modelReset, this, &ConversationFilter::countChanged);
    connect(this, &QAbstractItemModel::layoutChanged, this, &ConversationFilter::countChanged);
}

QObject *ConversationFilter::source() const
{
    return sourceModel();
}

void ConversationFilter::setSource(QObject *source)
{
    QAbstractItemModel *model = qobject_cast<QAbstractItemModel *>(source);
    if (model == sourceModel()) {
        return;
    }
    setSourceModel(model);
    if (m_byTime) {
        sort(0, Qt::DescendingOrder);
    }
    emit sourceChanged();
    emit countChanged();
}

bool ConversationFilter::archived() const
{
    return m_archived;
}

void ConversationFilter::setArchived(bool archived)
{
    if (archived != m_archived) {
        m_archived = archived;
        invalidateFilter();
        emit archivedChanged();
        emit countChanged();
    }
}

QString ConversationFilter::query() const
{
    return m_query;
}

void ConversationFilter::setQuery(const QString &query)
{
    if (query != m_query) {
        m_query = query;
        invalidateFilter();
        emit queryChanged();
        emit countChanged();
    }
}

bool ConversationFilter::byTime() const
{
    return m_byTime;
}

void ConversationFilter::setByTime(bool byTime)
{
    if (byTime != m_byTime) {
        m_byTime = byTime;
        // -1: the source's order.
        sort(byTime ? 0 : -1, Qt::DescendingOrder);
        emit byTimeChanged();
    }
}

int ConversationFilter::count() const
{
    return rowCount();
}

bool ConversationFilter::filterAcceptsRow(int sourceRow, const QModelIndex &sourceParent) const
{
    const QModelIndex index = sourceModel()->index(sourceRow, 0, sourceParent);
    if (!index.data(ConversationModel::ListedRole).toBool()
        || index.data(ConversationModel::ArchivedRole).toBool() != m_archived) {
        return false;
    }
    const QString query = m_query.trimmed();
    return query.isEmpty() || index.data(ConversationModel::NameRole).toString().contains(query, Qt::CaseInsensitive)
           || index.data(ConversationModel::IdentityRole).toString().contains(query, Qt::CaseInsensitive);
}

bool ConversationFilter::lessThan(const QModelIndex &left, const QModelIndex &right) const
{
    return left.data(ConversationModel::LastUpdateRole).toString()
           < right.data(ConversationModel::LastUpdateRole).toString();
}
