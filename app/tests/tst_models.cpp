// SPDX-License-Identifier: AGPL-3.0-only
// ConversationModel, ConversationFilter and MessageModel without a backend: the RPC wiring calls reset/update/remove,
// these tests call them directly (#60).
#include <QSignalSpy>
#include <QtTest>

#include "conversationmodel.h"
#include "messagemodel.h"

namespace {

QVariantMap conversation(const QString &id, const QString &lastUpdate, const QString &visibility = "show",
                         int unread = 0, const QString &name = QString())
{
    QVariantMap c;
    c.insert("id", id);
    c.insert("type", "contact");
    c.insert("name", name.isEmpty() ? QStringLiteral("Name ") + id : name);
    c.insert("identity", QStringLiteral("ID") + id);
    c.insert("visibility", visibility);
    c.insert("private", false);
    c.insert("unreadCount", unread);
    if (!lastUpdate.isEmpty()) {
        c.insert("lastUpdate", lastUpdate);
    }
    return c;
}

QStringList ids(const QAbstractItemModel &model)
{
    QStringList list;
    for (int i = 0; i < model.rowCount(); i++) {
        list << model.index(i, 0).data(ConversationModel::IdRole).toString();
    }
    return list;
}

QVariantMap message(const QString &id, const QString &direction = "inbound", const QString &text = "hi")
{
    QVariantMap m;
    m.insert("id", id);
    m.insert("conversationId", "1");
    m.insert("direction", direction);
    m.insert("type", "text");
    m.insert("text", text);
    m.insert("senderIdentity", direction == "outbound" ? "OWNIDENT" : "OTHERONE");
    m.insert("senderName", direction == "outbound" ? "" : "Other");
    m.insert("createdAt", "2026-12-08T10:00:00.000Z");
    m.insert("reactions", QVariantList());
    return m;
}

QVariantMap reaction(const QString &emoji, const QString &sender)
{
    QVariantMap r;
    r.insert("emoji", emoji);
    r.insert("senderIdentity", sender);
    r.insert("at", "2026-12-08T10:01:00.000Z");
    return r;
}

QStringList messageIds(const MessageModel &model)
{
    QStringList list;
    for (int i = 0; i < model.rowCount(); i++) {
        list << model.get(i).value("id").toString();
    }
    return list;
}

} // namespace

class TestModels : public QObject
{
    Q_OBJECT

private slots:
    void conversationsResetInDesktopOrder()
    {
        ConversationModel model;
        QSignalSpy reset(&model, &QAbstractItemModel::modelReset);
        model.reset(QVariantList() << conversation("a", "2026-12-01T10:00:00Z", "show", 2)
                                   << conversation("b", "2026-12-03T10:00:00Z", "archived", 1)
                                   << conversation("c", "", "show")
                                   << conversation("d", "2026-11-01T10:00:00Z", "pinned", 4)
                                   << conversation("e", "2026-12-02T10:00:00Z"));
        QCOMPARE(reset.count(), 1);
        // Pinned first, then newest first; never-messaged last.
        QCOMPARE(ids(model), QStringList() << "d" << "b" << "e" << "a" << "c");
        QCOMPARE(model.unreadCount(), 7);
        QCOMPARE(model.archivedCount(), 1);
        QCOMPARE(model.get("e").value("name").toString(), QStringLiteral("Name e"));
        QVERIFY(model.get("zz").isEmpty());
        const QModelIndex pinned = model.index(0);
        QCOMPARE(pinned.data(ConversationModel::SectionRole).toString(), QStringLiteral("pinned"));
        QVERIFY(model.index(1).data(ConversationModel::SectionRole).toString().endsWith("Z"));
        QCOMPARE(model.index(4).data(ConversationModel::ListedRole).toBool(), false);
    }

    void conversationInsertedInPlace()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z")
                                   << conversation("b", "2026-12-01T10:00:00Z"));
        QSignalSpy inserted(&model, &QAbstractItemModel::rowsInserted);
        QSignalSpy changed(&model, &ConversationModel::conversationChanged);
        model.update(conversation("n", "2026-12-02T10:00:00Z", "show", 3));
        QCOMPARE(ids(model), QStringList() << "a" << "n" << "b");
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(inserted.at(0).at(1).toInt(), 1);
        QCOMPARE(changed.count(), 1);
        QCOMPARE(changed.at(0).at(0).toString(), QStringLiteral("n"));
        QCOMPARE(model.unreadCount(), 3);
    }

    void conversationUpdatedInPlace()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z")
                                   << conversation("b", "2026-12-01T10:00:00Z"));
        QSignalSpy data(&model, &QAbstractItemModel::dataChanged);
        QSignalSpy moved(&model, &QAbstractItemModel::rowsMoved);
        QSignalSpy unread(&model, &ConversationModel::unreadCountChanged);
        model.update(conversation("b", "2026-12-01T10:00:00Z", "show", 5, "Renamed"));
        QCOMPARE(ids(model), QStringList() << "a" << "b");
        QCOMPARE(moved.count(), 0);
        QCOMPARE(data.count(), 1);
        QCOMPARE(data.at(0).at(0).toModelIndex().row(), 1);
        QCOMPARE(model.index(1).data(ConversationModel::NameRole).toString(), QStringLiteral("Renamed"));
        QCOMPARE(unread.count(), 1);
    }

    void conversationReordered()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z")
                                   << conversation("b", "2026-12-02T10:00:00Z")
                                   << conversation("c", "2026-12-01T10:00:00Z"));
        QSignalSpy moved(&model, &QAbstractItemModel::rowsMoved);
        // A new message: to the top.
        model.update(conversation("c", "2026-12-04T10:00:00Z"));
        QCOMPARE(ids(model), QStringList() << "c" << "a" << "b");
        // Pinning goes first.
        model.update(conversation("b", "2026-12-02T10:00:00Z", "pinned"));
        QCOMPARE(ids(model), QStringList() << "b" << "c" << "a");
        // Unpinned: back to its place by time.
        model.update(conversation("b", "2026-12-02T10:00:00Z", "show"));
        QCOMPARE(ids(model), QStringList() << "c" << "a" << "b");
        QCOMPARE(moved.count(), 3);
    }

    void conversationRemoved()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z", "show", 1)
                                   << conversation("g", "2026-12-02T10:00:00Z", "archived", 2));
        QSignalSpy removed(&model, &QAbstractItemModel::rowsRemoved);
        model.remove("g");
        model.remove("x");
        QCOMPARE(ids(model), QStringList() << "a");
        QCOMPARE(removed.count(), 1);
        QCOMPARE(model.unreadCount(), 1);
        QCOMPARE(model.archivedCount(), 0);
        QVERIFY(model.get("g").isEmpty());
    }

    void conversationsCleared()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z", "archived", 2));
        QSignalSpy count(&model, &ConversationModel::countChanged);
        model.clear();
        QCOMPARE(model.rowCount(), 0);
        QCOMPARE(model.unreadCount(), 0);
        QCOMPARE(model.archivedCount(), 0);
        QCOMPARE(count.count(), 1);
    }

    void filterShowsChatsArchivedAndSearch()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z", "show", 0, "Alice")
                                   << conversation("b", "2026-12-02T10:00:00Z", "archived", 0, "Bob")
                                   << conversation("c", "", "show", 0, "Carol")
                                   << conversation("d", "2026-12-01T10:00:00Z", "pinned", 0, "Dave"));
        ConversationFilter filter;
        filter.setSource(&model);
        QCOMPARE(ids(filter), QStringList() << "d" << "a");
        filter.setArchived(true);
        QCOMPARE(ids(filter), QStringList() << "b");
        filter.setArchived(false);
        filter.setQuery(" ALI ");
        QCOMPARE(ids(filter), QStringList() << "a");
        filter.setQuery("idd");
        QCOMPARE(ids(filter), QStringList() << "d");
        filter.setQuery(QString());

        // Follows the source: Carol's first message lists her.
        QSignalSpy count(&filter, &ConversationFilter::countChanged);
        model.update(conversation("c", "2026-12-04T10:00:00Z", "show", 0, "Carol"));
        QCOMPARE(ids(filter), QStringList() << "d" << "c" << "a");
        QVERIFY(count.count() >= 1);
        QCOMPARE(filter.count(), 3);
    }

    void filterByTimeIgnoresPinning()
    {
        ConversationModel model;
        model.reset(QVariantList() << conversation("a", "2026-12-03T10:00:00Z")
                                   << conversation("p", "2026-12-01T10:00:00Z", "pinned"));
        ConversationFilter cover;
        cover.setByTime(true);
        cover.setSource(&model);
        QCOMPARE(ids(cover), QStringList() << "a" << "p");
        model.update(conversation("p", "2026-12-05T10:00:00Z", "pinned"));
        QCOMPARE(ids(cover), QStringList() << "p" << "a");
    }

    void messageRoles()
    {
        QVariantMap own = message("1", "outbound", "mine");
        own.insert("status", "read");
        own.insert("editedAt", "2026-12-08T10:02:00.000Z");
        QVariantMap can;
        can.insert("react", "legacy");
        can.insert("edit", true);
        own.insert("can", can);
        own.insert("reactions", QVariantList() << reaction("👍", "OTHERONE") << reaction("❤️", "OWNIDENT")
                                               << reaction("👍", "OWNIDENT"));
        const QVariantMap item = MessageModel::item(own, "OWNIDENT");
        QCOMPARE(item.value("senderName").toString(), QStringLiteral("You"));
        QCOMPARE(item.value("outbound").toBool(), true);
        QCOMPARE(item.value("edited").toBool(), true);
        QCOMPARE(item.value("canReact").toString(), QStringLiteral("legacy"));
        QCOMPARE(item.value("canEdit").toBool(), true);
        QCOMPARE(item.value("canQuote").toBool(), false);
        // Grouped by emoji, in order of first use.
        const QVariantList reactions = item.value("reactions").toList();
        QCOMPARE(reactions.size(), 2);
        QCOMPARE(reactions.at(0).toMap().value("emoji").toString(), QStringLiteral("👍"));
        QCOMPARE(reactions.at(0).toMap().value("count").toInt(), 2);
        QCOMPARE(reactions.at(0).toMap().value("own").toBool(), true);
        QCOMPARE(item.value("ownReactions").toStringList(), QStringList() << "❤️" << "👍");

        const QVariantMap inbound = MessageModel::item(message("2"), "OWNIDENT");
        QCOMPARE(inbound.value("senderName").toString(), QStringLiteral("Other"));
        QCOMPARE(inbound.value("canReact").toString(), QStringLiteral("none"));
        QVERIFY(inbound.value("day").toString().endsWith("Z"));

        QVariantMap poll = message("3");
        poll.insert("type", "poll");
        poll.remove("text");
        QCOMPARE(MessageModel::item(poll, "OWNIDENT").value("text").toString(), QStringLiteral("[poll]"));

        QVariantMap located = message("4");
        QVariantMap location;
        location.insert("lat", 47.5);
        location.insert("lon", 8.5);
        location.insert("label", "Zürich");
        located.insert("location", location);
        const QVariantMap card = MessageModel::item(located, "OWNIDENT");
        QCOMPARE(card.value("hasLocation").toBool(), true);
        QCOMPARE(card.value("text").toString(), QString());
        QCOMPARE(card.value("locationLabel").toString(), QStringLiteral("Zürich"));
    }

    void messageQuotes()
    {
        QVariantMap quoting = message("1");
        QVariantMap quote;
        quote.insert("id", "0");
        quote.insert("type", "image");
        quote.insert("senderIdentity", "OWNIDENT");
        quoting.insert("quote", quote);
        QVariantMap item = MessageModel::item(quoting, "OWNIDENT");
        QCOMPARE(item.value("hasQuote").toBool(), true);
        QCOMPARE(item.value("quoteId").toString(), QStringLiteral("0"));
        QCOMPARE(item.value("quoteSender").toString(), QStringLiteral("You"));
        QCOMPARE(item.value("quoteText").toString(), QStringLiteral("Photo"));

        quoting.insert("quote", "not-found");
        item = MessageModel::item(quoting, "OWNIDENT");
        QCOMPARE(item.value("hasQuote").toBool(), true);
        QCOMPARE(item.value("quoteId").toString(), QString());
        QCOMPARE(item.value("quoteText").toString(), QStringLiteral("This message could not be found"));

        QCOMPARE(MessageModel::item(message("2"), "OWNIDENT").value("hasQuote").toBool(), false);
    }

    void messagesResetInsertUpdateRemove()
    {
        MessageModel model;
        QSignalSpy reset(&model, &QAbstractItemModel::modelReset);
        // messages.page: oldest first. The model: newest first.
        model.reset(QVariantList() << message("1") << message("2"), "OWNIDENT");
        QCOMPARE(reset.count(), 1);
        QCOMPARE(messageIds(model), QStringList() << "2" << "1");
        QVERIFY(model.atStart());

        QSignalSpy inserted(&model, &QAbstractItemModel::rowsInserted);
        QVERIFY(model.update(message("3"), "OWNIDENT"));
        QCOMPARE(messageIds(model), QStringList() << "3" << "2" << "1");
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(inserted.at(0).at(1).toInt(), 0);

        QSignalSpy data(&model, &QAbstractItemModel::dataChanged);
        QVERIFY(!model.update(message("2", "inbound", "edited"), "OWNIDENT"));
        QCOMPARE(data.count(), 1);
        QCOMPARE(data.at(0).at(0).toModelIndex().row(), 1);
        QCOMPARE(model.get(1).value("text").toString(), QStringLiteral("edited"));
        QCOMPARE(model.index(1).data(Qt::UserRole + 7).toString(), QStringLiteral("edited")); // "text"
        QCOMPARE(model.indexOf("1"), 2);
        QCOMPARE(model.indexOf("x"), -1);

        QSignalSpy removed(&model, &QAbstractItemModel::rowsRemoved);
        model.remove("2");
        model.remove("x");
        QCOMPARE(messageIds(model), QStringList() << "3" << "1");
        QCOMPARE(removed.count(), 1);

        model.reset(QVariantList(), QString());
        QCOMPARE(model.rowCount(), 0);
        QVERIFY(model.get(0).isEmpty());
    }

    void messagesPageOlder()
    {
        MessageModel model;
        QVariantList newest;
        for (int i = 51; i <= 100; i++) {
            newest << message(QString::number(i));
        }
        model.reset(newest, "OWNIDENT");
        QCOMPARE(model.rowCount(), 50);
        QVERIFY(!model.atStart());
        QCOMPARE(model.get(0).value("id").toString(), QStringLiteral("100"));

        QVariantList older;
        for (int i = 21; i <= 50; i++) {
            older << message(QString::number(i));
        }
        // An event that arrived while the page was loading is already there.
        older << message("51");
        QSignalSpy inserted(&model, &QAbstractItemModel::rowsInserted);
        QSignalSpy atStart(&model, &MessageModel::atStartChanged);
        model.appendOlder(older, "OWNIDENT");
        QCOMPARE(model.rowCount(), 80);
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(inserted.at(0).at(1).toInt(), 50);
        QCOMPARE(inserted.at(0).at(2).toInt(), 79);
        QCOMPARE(model.get(50).value("id").toString(), QStringLiteral("50"));
        QCOMPARE(model.get(79).value("id").toString(), QStringLiteral("21"));
        // Fewer than a page: nothing older.
        QVERIFY(model.atStart());
        QCOMPARE(atStart.count(), 1);
    }

    void messagesFirstOfDay()
    {
        MessageModel model;
        QVariantMap yesterday = message("1");
        yesterday.insert("createdAt", "2026-12-06T12:00:00.000Z");
        QVariantMap morning = message("2");
        morning.insert("createdAt", "2026-12-08T09:00:00.000Z");
        QVariantMap noon = message("3");
        noon.insert("createdAt", "2026-12-08T12:00:00.000Z");
        model.reset(QVariantList() << yesterday << morning << noon, "OWNIDENT");
        const int role = model.roleNames().key("firstOfDay");
        QCOMPARE(model.index(0).data(role).toBool(), false); // noon: morning is the same day
        QCOMPARE(model.index(1).data(role).toBool(), true);  // morning: yesterday is older
        QCOMPARE(model.index(2).data(role).toBool(), true);  // the oldest loaded

        // Removing the morning makes noon the first of its day.
        QSignalSpy data(&model, &QAbstractItemModel::dataChanged);
        model.remove("2");
        QCOMPARE(model.index(0).data(role).toBool(), true);
        QCOMPARE(data.count(), 1);
        QCOMPARE(data.at(0).at(0).toModelIndex().row(), 0);
    }

    void messagesLoadUntil()
    {
        MessageModel model;
        QSignalSpy target(&model, &MessageModel::targetLoaded);
        model.reset(QVariantList() << message("1") << message("2"), "OWNIDENT");
        model.loadUntil("1");
        QCOMPARE(target.count(), 1);
        QCOMPARE(target.at(0).at(0).toInt(), 1);
        // Everything is loaded: not there.
        model.loadUntil("0");
        QCOMPARE(target.count(), 2);
        QCOMPARE(target.at(1).at(0).toInt(), -1);
    }

    void messageActionsWithoutBackendFail()
    {
        MessageModel model;
        QSignalSpy sendFailed(&model, &MessageModel::sendFailed);
        QSignalSpy filesSent(&model, &MessageModel::filesSent);
        QSignalSpy failed(&model, &MessageModel::failed);
        model.sendText("hello", "7");
        model.sendFiles(QVariantList());
        model.react("1", "👍", false);
        QCOMPARE(sendFailed.count(), 1);
        QCOMPARE(sendFailed.at(0).at(0).toString(), QStringLiteral("hello"));
        QCOMPARE(sendFailed.at(0).at(1).toString(), QStringLiteral("7"));
        QCOMPARE(filesSent.count(), 1);
        QVERIFY(!filesSent.at(0).at(0).toString().isEmpty());
        QCOMPARE(failed.count(), 1);
    }
};

int runModelTests(int argc, char **argv)
{
    TestModels test;
    return QTest::qExec(&test, argc, argv);
}

#include "tst_models.moc"
