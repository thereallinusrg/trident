// SPDX-License-Identifier: AGPL-3.0-only
#include "messagemodel.h"

#include "rpcclient.h"

#include <QDateTime>
#include <QStringList>
#include <QtDebug>

namespace {

// The role names, in role order. Flat values as the delegates use them; `reactions` is a list.
const char *const RoleNames[] = {
    "id", "type", "outbound", "senderName", "senderColor", "day", "text", "createdAt", "html", "bigEmoji", "status",
    "mediaType", "fileName", "fileState", "fileSize", "duration", "animated", "sticker", "hasThumbnail",
    "hasLocation", "lat", "lon", "locationLabel", "reactions", "ownReactions", "canReact", "canQuote", "canForward",
    "canEdit", "canDeleteForEveryone", "canDeleteForMe", "edited", "hasQuote", "quoteId", "quoteSender", "quoteText",
    // Computed from the neighbours, not stored: the oldest loaded message of its day (it shows the day above it).
    "firstOfDay",
};
const int RoleCount = sizeof(RoleNames) / sizeof(RoleNames[0]);
const int FirstOfDay = RoleCount - 1;

// Types the delegate shows; others show as "[type]".
const QStringList ShownTypes = {QStringLiteral("text"),  QStringLiteral("image"), QStringLiteral("video"),
                                QStringLiteral("audio"), QStringLiteral("file"),  QStringLiteral("deleted")};

QString str(const QVariantMap &map, const char *key)
{
    return map.value(QLatin1String(key)).toString();
}

QString localMidnight(const QString &iso)
{
    const QDateTime time = QDateTime::fromString(iso, Qt::ISODate);
    if (!time.isValid()) {
        return QString();
    }
    return QDateTime(time.toLocalTime().date(), QTime(0, 0), Qt::LocalTime).toUTC().toString(Qt::ISODate);
}

// A short text for a message in a quote: its text or caption, else what it is.
QString previewText(const QString &type, const QString &text)
{
    if (type == QLatin1String("deleted")) {
        return MessageModel::tr("This message was deleted");
    }
    if (!text.isEmpty()) {
        return text;
    }
    if (type == QLatin1String("image")) {
        return MessageModel::tr("Photo");
    }
    if (type == QLatin1String("video")) {
        return MessageModel::tr("Video");
    }
    if (type == QLatin1String("audio")) {
        return MessageModel::tr("Audio");
    }
    if (type == QLatin1String("file")) {
        return MessageModel::tr("File");
    }
    if (type == QLatin1String("poll")) {
        return MessageModel::tr("Poll");
    }
    return QString();
}

QString errorMessage(const QVariant &error)
{
    return error.toMap().value(QStringLiteral("message")).toString();
}

} // namespace

MessageModel::MessageModel(QObject *parent)
    : QAbstractListModel(parent)
    , m_complete(false)
    , m_open(false)
    , m_loadingOlder(false)
    , m_atStart(false)
    , m_searchPages(0)
{
    connect(this, &QAbstractItemModel::rowsInserted, this, &MessageModel::countChanged);
    connect(this, &QAbstractItemModel::rowsRemoved, this, &MessageModel::countChanged);
    connect(this, &QAbstractItemModel::modelReset, this, &MessageModel::countChanged);
}

MessageModel::~MessageModel()
{
    close();
}

QObject *MessageModel::client() const
{
    return m_client.data();
}

void MessageModel::setClient(QObject *client)
{
    RpcClient *rpc = qobject_cast<RpcClient *>(client);
    if (rpc == m_client.data()) {
        return;
    }
    if (!m_client.isNull()) {
        close();
        disconnect(m_client.data(), nullptr, this, nullptr);
    }
    m_client = rpc;
    if (rpc != nullptr) {
        // A restarted backend knows nothing about this conversation.
        connect(rpc, &RpcClient::connectedChanged, this, [this]() {
            if (m_client->isConnected()) {
                open();
            } else {
                m_open = false;
            }
        });
        connect(rpc, &RpcClient::notification, this, [this](const QString &method, const QVariantMap &params) {
            if (method == QLatin1String("messages.events")) {
                const QVariantMap message = params.value(QStringLiteral("message")).toMap();
                if (str(message, "conversationId") != m_conversationId) {
                    return;
                }
                if (update(message, ownIdentity())) {
                    emit appended(str(message, "direction") == QLatin1String("outbound"));
                }
                if (str(message, "direction") == QLatin1String("inbound")) {
                    emit received();
                }
            } else if (method == QLatin1String("messages.removed")
                       && str(params, "conversationId") == m_conversationId) {
                const QString messageId = str(params, "messageId");
                remove(messageId);
                emit removed(messageId);
            }
        });
    }
    emit clientChanged();
    open();
}

QString MessageModel::conversationId() const
{
    return m_conversationId;
}

void MessageModel::setConversationId(const QString &conversationId)
{
    if (conversationId == m_conversationId) {
        return;
    }
    close();
    m_conversationId = conversationId;
    m_target.clear();
    setLoadingOlder(false);
    reset(QVariantList(), QString());
    setAtStart(false);
    emit conversationIdChanged();
    open();
}

bool MessageModel::loadingOlder() const
{
    return m_loadingOlder;
}

bool MessageModel::atStart() const
{
    return m_atStart;
}

void MessageModel::setLoadingOlder(bool loading)
{
    if (loading != m_loadingOlder) {
        m_loadingOlder = loading;
        emit loadingOlderChanged();
    }
}

void MessageModel::setAtStart(bool atStart)
{
    if (atStart != m_atStart) {
        m_atStart = atStart;
        emit atStartChanged();
    }
}

void MessageModel::classBegin()
{
}

void MessageModel::componentComplete()
{
    m_complete = true;
    open();
}

int MessageModel::rowCount(const QModelIndex &parent) const
{
    return parent.isValid() ? 0 : m_items.size();
}

QVariant MessageModel::data(const QModelIndex &index, int role) const
{
    const int name = role - Qt::UserRole - 1;
    if (!index.isValid() || index.row() >= m_items.size() || name < 0 || name >= RoleCount) {
        return QVariant();
    }
    const int row = index.row();
    if (name == FirstOfDay) {
        return row == m_items.size() - 1 || str(m_items.at(row), "day") != str(m_items.at(row + 1), "day");
    }
    return m_items.at(row).value(QLatin1String(RoleNames[name]));
}

QHash<int, QByteArray> MessageModel::roleNames() const
{
    QHash<int, QByteArray> names;
    for (int i = 0; i < RoleCount; i++) {
        names.insert(Qt::UserRole + 1 + i, RoleNames[i]);
    }
    return names;
}

QVariantMap MessageModel::get(int row) const
{
    return row >= 0 && row < m_items.size() ? m_items.at(row) : QVariantMap();
}

int MessageModel::indexOf(const QString &messageId) const
{
    for (int i = 0; i < m_items.size(); i++) {
        if (str(m_items.at(i), "id") == messageId) {
            return i;
        }
    }
    return -1;
}

void MessageModel::loadOlder()
{
    if (m_loadingOlder || m_atStart || m_items.isEmpty() || m_client.isNull() || !m_client->isConnected()) {
        return;
    }
    setLoadingOlder(true);
    QVariantMap params;
    params.insert(QStringLiteral("conversationId"), m_conversationId);
    params.insert(QStringLiteral("before"), str(m_items.last(), "id"));
    params.insert(QStringLiteral("limit"), PageSize);
    QPointer<MessageModel> self(this);
    const QString conversationId = m_conversationId;
    m_client->call(QStringLiteral("messages.page"), params,
                   [self, conversationId](const QVariant &error, const QVariant &result) {
                       if (self.isNull() || self->m_conversationId != conversationId) {
                           return;
                       }
                       self->setLoadingOlder(false);
                       if (!error.isNull()) {
                           qWarning() << "messages.page failed:" << errorMessage(error);
                           if (!self->m_target.isEmpty()) {
                               self->m_target.clear();
                               emit self->targetLoaded(-1);
                           }
                           return;
                       }
                       self->appendOlder(result.toList(), self->ownIdentity());
                       self->continueSearch();
                   });
}

void MessageModel::loadUntil(const QString &messageId)
{
    const int row = indexOf(messageId);
    if (row >= 0) {
        emit targetLoaded(row);
        return;
    }
    m_target = messageId;
    m_searchPages = 0;
    if (m_atStart) {
        m_target.clear();
        emit targetLoaded(-1);
    } else if (!m_loadingOlder) {
        loadOlder();
        // Not connected, or nothing loaded yet: loadOlder didn't start.
        if (!m_loadingOlder) {
            m_target.clear();
            emit targetLoaded(-1);
        }
    }
}

// After a page: done if loadUntil's message is there, else the next page.
void MessageModel::continueSearch()
{
    if (m_target.isEmpty()) {
        return;
    }
    const int row = indexOf(m_target);
    if (row >= 0 || m_atStart || ++m_searchPages >= MaxSearchPages) {
        m_target.clear();
        emit targetLoaded(row);
        return;
    }
    loadOlder();
}

void MessageModel::sendText(const QString &text, const QString &quotedMessageId)
{
    QVariantMap params;
    params.insert(QStringLiteral("text"), text);
    if (!quotedMessageId.isEmpty()) {
        params.insert(QStringLiteral("quotedMessageId"), quotedMessageId);
    }
    QPointer<MessageModel> self(this);
    call(QStringLiteral("messages.sendText"), params, [self, text, quotedMessageId](const QString &error) {
        if (!error.isEmpty()) {
            emit self->sendFailed(text, quotedMessageId, error);
        }
    });
}

void MessageModel::edit(const QString &messageId, const QString &text)
{
    QVariantMap params;
    params.insert(QStringLiteral("messageId"), messageId);
    params.insert(QStringLiteral("text"), text);
    QPointer<MessageModel> self(this);
    call(QStringLiteral("messages.edit"), params, [self, messageId, text](const QString &error) {
        if (!error.isEmpty()) {
            emit self->editFailed(messageId, text, error);
        }
    });
}

void MessageModel::react(const QString &messageId, const QString &emoji, bool withdraw)
{
    QVariantMap params;
    params.insert(QStringLiteral("messageId"), messageId);
    params.insert(QStringLiteral("emoji"), emoji);
    params.insert(QStringLiteral("withdraw"), withdraw);
    call(QStringLiteral("messages.react"), params);
}

void MessageModel::deleteMessage(const QString &messageId, bool forEveryone)
{
    QVariantMap params;
    params.insert(QStringLiteral("messageId"), messageId);
    params.insert(QStringLiteral("forEveryone"), forEveryone);
    call(QStringLiteral("messages.delete"), params);
}

void MessageModel::sendFiles(const QVariantList &files)
{
    QVariantMap params;
    params.insert(QStringLiteral("files"), files);
    QPointer<MessageModel> self(this);
    call(QStringLiteral("messages.sendFiles"), params, [self](const QString &error) { emit self->filesSent(error); });
}

// `done` runs only while this model exists, with "" on success; without `done`, errors go to `failed`.
void MessageModel::call(const QString &method, QVariantMap params, const std::function<void(const QString &)> &done)
{
    QPointer<MessageModel> self(this);
    if (m_client.isNull()) {
        if (done) {
            done(tr("Not connected"));
        } else {
            emit failed(tr("Not connected"));
        }
        return;
    }
    params.insert(QStringLiteral("conversationId"), m_conversationId);
    m_client->call(method, params, [self, done, method](const QVariant &error, const QVariant &) {
        if (self.isNull()) {
            return;
        }
        if (!error.isNull()) {
            qWarning() << method << "failed:" << errorMessage(error);
        }
        const QString message = error.isNull() ? QString() : RpcClient::describeError(error);
        if (done) {
            done(message);
        } else if (!error.isNull()) {
            emit self->failed(message);
        }
    });
}

void MessageModel::open()
{
    if (!m_complete || m_client.isNull() || m_conversationId.isEmpty() || !m_client->isConnected()) {
        return;
    }
    QVariantMap params;
    params.insert(QStringLiteral("conversationId"), m_conversationId);
    m_client->call(QStringLiteral("conversations.open"), params, RpcClient::NativeCallback(
                       [](const QVariant &error, const QVariant &) {
                           if (!error.isNull()) {
                               qWarning() << "conversations.open failed:" << errorMessage(error);
                           }
                       }));
    m_open = true;
    QPointer<MessageModel> self(this);
    const QString conversationId = m_conversationId;
    params.insert(QStringLiteral("limit"), PageSize);
    m_client->call(QStringLiteral("messages.page"), params,
                   [self, conversationId](const QVariant &error, const QVariant &result) {
                       if (self.isNull() || self->m_conversationId != conversationId) {
                           return;
                       }
                       if (!error.isNull()) {
                           qWarning() << "messages.page failed:" << errorMessage(error);
                           // Otherwise the chat just looks empty, with only messages arriving from now on.
                           emit self->failed(tr("Could not load the messages: %1").arg(RpcClient::describeError(error)));
                           return;
                       }
                       self->reset(result.toList(), self->ownIdentity());
                   });
}

void MessageModel::close()
{
    if (!m_open || m_client.isNull() || !m_client->isConnected()) {
        m_open = false;
        return;
    }
    m_open = false;
    QVariantMap params;
    params.insert(QStringLiteral("conversationId"), m_conversationId);
    m_client->call(QStringLiteral("conversations.close"), params,
                   RpcClient::NativeCallback([](const QVariant &, const QVariant &) {}));
}

QString MessageModel::ownIdentity() const
{
    return m_client.isNull() ? QString() : str(m_client->state(), "identity");
}

void MessageModel::reset(const QVariantList &messages, const QString &ownIdentity)
{
    beginResetModel();
    m_items.clear();
    m_items.reserve(messages.size());
    for (int i = messages.size() - 1; i >= 0; i--) {
        const QVariantMap entry = item(messages.at(i).toMap(), ownIdentity);
        if (indexOf(str(entry, "id")) < 0) {
            m_items.append(entry);
        }
    }
    endResetModel();
    setAtStart(messages.size() < PageSize);
}

void MessageModel::appendOlder(const QVariantList &messages, const QString &ownIdentity)
{
    QVector<QVariantMap> older;
    for (int i = messages.size() - 1; i >= 0; i--) {
        const QVariantMap entry = item(messages.at(i).toMap(), ownIdentity);
        // A message may have arrived twice (an event while the page was loading).
        if (indexOf(str(entry, "id")) < 0) {
            older.append(entry);
        }
    }
    if (!older.isEmpty()) {
        const int first = m_items.size();
        beginInsertRows(QModelIndex(), first, first + older.size() - 1);
        m_items += older;
        endInsertRows();
        // The previous oldest message may no longer be the first of its day.
        if (first > 0) {
            emit dataChanged(index(first - 1), index(first - 1));
        }
    }
    setAtStart(messages.size() < PageSize);
}

bool MessageModel::update(const QVariantMap &message, const QString &ownIdentity)
{
    const QVariantMap entry = item(message, ownIdentity);
    const int row = indexOf(str(entry, "id"));
    if (row >= 0) {
        m_items[row] = entry;
        emit dataChanged(index(row), index(row));
        return false;
    }
    beginInsertRows(QModelIndex(), 0, 0);
    m_items.prepend(entry);
    endInsertRows();
    return true;
}

void MessageModel::remove(const QString &messageId)
{
    const int row = indexOf(messageId);
    if (row < 0) {
        return;
    }
    beginRemoveRows(QModelIndex(), row, row);
    m_items.remove(row);
    endRemoveRows();
    // The newer neighbour now follows a different message.
    if (row > 0) {
        emit dataChanged(index(row - 1), index(row - 1));
    }
}

QVariantMap MessageModel::item(const QVariantMap &message, const QString &ownIdentity)
{
    const QVariantMap file = message.value(QStringLiteral("file")).toMap();
    const QVariantMap location = message.value(QStringLiteral("location")).toMap();
    const QVariantMap can = message.value(QStringLiteral("can")).toMap();
    const QVariant quote = message.value(QStringLiteral("quote"));
    const bool hasLocation = message.contains(QStringLiteral("location"));
    const bool outbound = str(message, "direction") == QLatin1String("outbound");
    const QString type = str(message, "type");
    const QString mediaType = str(file, "mediaType");

    QString senderName = str(message, "senderName");
    if (outbound) {
        senderName = tr("You");
    } else if (senderName.isEmpty()) {
        senderName = str(message, "senderIdentity");
    }
    // Text messages: the text; media: the caption; locations: shown as a card instead.
    QString text = str(message, "text");
    if (hasLocation) {
        text.clear();
    } else if (text.isEmpty() && !ShownTypes.contains(type)) {
        text = QStringLiteral("[%1]").arg(type);
    }

    // Grouped by emoji, in order of first use (Whisperfish: grouped_reactions.rs).
    QVariantList reactions;
    QStringList own;
    QStringList order;
    QHash<QString, int> counts;
    for (const QVariant &value : message.value(QStringLiteral("reactions")).toList()) {
        const QVariantMap reaction = value.toMap();
        const QString emoji = str(reaction, "emoji");
        if (!counts.contains(emoji)) {
            order.append(emoji);
        }
        counts[emoji]++;
        if (str(reaction, "senderIdentity") == ownIdentity && !own.contains(emoji)) {
            own.append(emoji);
        }
    }
    for (const QString &emoji : order) {
        QVariantMap group;
        group.insert(QStringLiteral("emoji"), emoji);
        group.insert(QStringLiteral("count"), counts.value(emoji));
        group.insert(QStringLiteral("own"), own.contains(emoji));
        reactions.append(group);
    }

    // `quote` is a Quote, 'not-found', or absent.
    const bool hasQuote = quote.isValid() && !quote.isNull();
    const bool quoteFound = hasQuote && quote.type() != QVariant::String;
    const QVariantMap quoted = quoteFound ? quote.toMap() : QVariantMap();
    QString quoteSender;
    if (quoteFound) {
        quoteSender = str(quoted, "senderIdentity") == ownIdentity ? tr("You")
                      : !str(quoted, "senderName").isEmpty()      ? str(quoted, "senderName")
                                                                  : str(quoted, "senderIdentity");
    }

    QVariantMap item;
    item.insert(QStringLiteral("id"), str(message, "id"));
    item.insert(QStringLiteral("type"), type);
    item.insert(QStringLiteral("outbound"), outbound);
    item.insert(QStringLiteral("senderName"), senderName);
    item.insert(QStringLiteral("senderColor"), str(message, "senderColor"));
    item.insert(QStringLiteral("day"), localMidnight(str(message, "createdAt")));
    item.insert(QStringLiteral("text"), text);
    item.insert(QStringLiteral("createdAt"), str(message, "createdAt"));
    // Desktop's formatting (markup, mention names, links) as StyledText, if any (RPC `Message.html`).
    item.insert(QStringLiteral("html"), hasLocation ? QString() : str(message, "html"));
    item.insert(QStringLiteral("bigEmoji"), message.value(QStringLiteral("bigEmoji")).toBool());
    item.insert(QStringLiteral("status"), str(message, "status"));
    item.insert(QStringLiteral("mediaType"), mediaType);
    item.insert(QStringLiteral("fileName"), str(file, "name"));
    item.insert(QStringLiteral("fileState"), str(file, "state"));
    item.insert(QStringLiteral("fileSize"), file.value(QStringLiteral("size")).toDouble());
    item.insert(QStringLiteral("duration"), file.value(QStringLiteral("duration")).toDouble());
    item.insert(QStringLiteral("animated"),
                file.value(QStringLiteral("animated")).toBool() || mediaType == QLatin1String("image/gif"));
    item.insert(QStringLiteral("sticker"), file.value(QStringLiteral("sticker")).toBool());
    item.insert(QStringLiteral("hasThumbnail"), file.value(QStringLiteral("hasThumbnail")).toBool());
    item.insert(QStringLiteral("hasLocation"), hasLocation);
    item.insert(QStringLiteral("lat"), location.value(QStringLiteral("lat")).toDouble());
    item.insert(QStringLiteral("lon"), location.value(QStringLiteral("lon")).toDouble());
    item.insert(QStringLiteral("locationLabel"), str(location, "label"));
    item.insert(QStringLiteral("reactions"), reactions);
    item.insert(QStringLiteral("ownReactions"), own);
    item.insert(QStringLiteral("canReact"),
                can.contains(QStringLiteral("react")) ? str(can, "react") : QStringLiteral("none"));
    item.insert(QStringLiteral("canQuote"), can.value(QStringLiteral("quote")).toBool());
    item.insert(QStringLiteral("canForward"), can.value(QStringLiteral("forward")).toBool());
    item.insert(QStringLiteral("canEdit"), can.value(QStringLiteral("edit")).toBool());
    item.insert(QStringLiteral("canDeleteForEveryone"), can.value(QStringLiteral("deleteForEveryone")).toBool());
    item.insert(QStringLiteral("canDeleteForMe"), can.value(QStringLiteral("deleteForMe")).toBool());
    item.insert(QStringLiteral("edited"), !str(message, "editedAt").isEmpty());
    item.insert(QStringLiteral("hasQuote"), hasQuote);
    item.insert(QStringLiteral("quoteId"), str(quoted, "id"));
    item.insert(QStringLiteral("quoteSender"), quoteSender);
    item.insert(QStringLiteral("quoteText"),
                !hasQuote     ? QString()
                : !quoteFound ? tr("This message could not be found")
                              : previewText(str(quoted, "type"), str(quoted, "text")));
    return item;
}
