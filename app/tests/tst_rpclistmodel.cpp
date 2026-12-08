// SPDX-License-Identifier: AGPL-3.0-only
// RpcListModel without a backend: rows from setItems, the search, get, and reload without a client (#60).
#include <QSignalSpy>
#include <QtTest>

#include "rpclistmodel.h"

namespace {

QVariantMap contact(const QString &identity, const QString &name)
{
    QVariantMap c;
    c.insert("identity", identity);
    c.insert("name", name);
    return c;
}

QStringList identities(const RpcListModel &model)
{
    QStringList list;
    for (int i = 0; i < model.rowCount(); i++) {
        list << model.index(i, 0).data(RpcListModel::ItemRole).toMap().value("identity").toString();
    }
    return list;
}

} // namespace

class TestRpcListModel : public QObject
{
    Q_OBJECT

private slots:
    void itemsAndSearch()
    {
        RpcListModel model;
        QSignalSpy count(&model, &RpcListModel::countChanged);
        model.setItems(QVariantList() << contact("ECHOECHO", "Echo") << contact("ALPHA001", "Alice")
                                      << contact("BRAVO002", QString()));
        QCOMPARE(identities(model), QStringList() << "ECHOECHO" << "ALPHA001" << "BRAVO002");
        QCOMPARE(count.count(), 1);

        // Name or identity, any case; blanks around the query don't count.
        model.setQuery(" ali ");
        QCOMPARE(identities(model), QStringList() << "ALPHA001");
        model.setQuery("bravo");
        QCOMPARE(identities(model), QStringList() << "BRAVO002");
        QCOMPARE(model.get(0).value("identity").toString(), QStringLiteral("BRAVO002"));
        QVERIFY(model.get(1).isEmpty());
        model.setQuery("nobody");
        QCOMPARE(model.rowCount(), 0);

        // The query stays when the items change.
        model.setQuery("e");
        model.setItems(QVariantList() << contact("ZULU0003", "Zed"));
        QCOMPARE(identities(model), QStringList() << "ZULU0003");
        model.setQuery(QString());
        QCOMPARE(model.roleNames().value(RpcListModel::ItemRole), QByteArray("item"));
    }

    void searchFields()
    {
        RpcListModel model;
        model.setItems(QVariantList() << contact("ECHOECHO", "Echo"));
        model.setProperty("searchFields", QStringList() << "name");
        model.setQuery("ECHOE");
        QCOMPARE(model.rowCount(), 0);
        model.setQuery("cho");
        QCOMPARE(model.rowCount(), 1);
    }

    void reloadWithoutClientDoesNothing()
    {
        RpcListModel model;
        model.setProperty("method", "contacts.list");
        model.setClient(this); // not an RpcClient
        QVERIFY(model.client() == nullptr);
        QTest::ignoreMessage(QtWarningMsg, "RpcListModel: no client or method");
        model.reload();
        QVERIFY(!model.loading());
    }
};

int runRpcListModelTests(int argc, char **argv)
{
    TestRpcListModel test;
    return QTest::qExec(&test, argc, argv);
}

#include "tst_rpclistmodel.moc"
