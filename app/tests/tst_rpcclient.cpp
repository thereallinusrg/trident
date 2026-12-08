// SPDX-License-Identifier: AGPL-3.0-only
// RpcClient against a fake backend on a QLocalServer (#73): line framing, getState on connect, callbacks by id,
// notifications, failing pending calls on disconnect, reconnecting, and the RPC version check.
#include <QJsonDocument>
#include <QJsonObject>
#include <QLocalServer>
#include <QLocalSocket>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "rpcclient.h"

namespace {

QByteArray line(const QVariantMap &message)
{
    return QJsonDocument(QJsonObject::fromVariantMap(message)).toJson(QJsonDocument::Compact) + '\n';
}

QVariantMap result(int id, const QVariant &value)
{
    QVariantMap message;
    message.insert("jsonrpc", "2.0");
    message.insert("id", id);
    message.insert("result", value);
    return message;
}

QVariantMap readyState(int version = 1)
{
    QVariantMap state;
    state.insert("rpcVersion", version);
    state.insert("state", "ready");
    state.insert("identity", "OWNIDENT");
    return state;
}

// The fake backend's side of one connection: reads request lines.
class Peer
{
public:
    QLocalSocket *socket = nullptr;
    QByteArray buffer;

    // Waits for the next request, running the event loop so the client gets to write.
    QVariantMap next()
    {
        for (int i = 0; i < 100 && buffer.indexOf('\n') < 0; i++) {
            QTest::qWait(20);
            buffer += socket->readAll();
        }
        const int end = buffer.indexOf('\n');
        if (end < 0) {
            return QVariantMap();
        }
        const QByteArray request = buffer.left(end);
        buffer.remove(0, end + 1);
        return QJsonDocument::fromJson(request).object().toVariantMap();
    }

    void send(const QByteArray &bytes)
    {
        socket->write(bytes);
        socket->flush();
    }
};

} // namespace

class TestRpcClient : public QObject
{
    Q_OBJECT

private:
    QTemporaryDir m_dir;
    QString m_path;
    QLocalServer *m_server = nullptr;

    // Starts `client` and accepts its connection; answers getState with `state`.
    Peer accept(RpcClient &client, const QVariantMap &state = readyState())
    {
        Peer peer;
        QSignalSpy connected(&client, &RpcClient::connectedChanged);
        client.start();
        for (int i = 0; i < 250 && !m_server->hasPendingConnections(); i++) {
            QTest::qWait(20);
        }
        if (!m_server->hasPendingConnections()) {
            return peer;
        }
        peer.socket = m_server->nextPendingConnection();
        connected.wait(1000);
        const QVariantMap request = peer.next();
        if (request.value("method").toString() == QLatin1String("getState")) {
            peer.send(line(result(request.value("id").toInt(), state)));
        }
        return peer;
    }

private slots:
    void init()
    {
        m_path = m_dir.path() + "/s";
        m_server = new QLocalServer(this);
        QVERIFY(m_server->listen(m_path));
    }

    void cleanup()
    {
        delete m_server;
        m_server = nullptr;
        QLocalServer::removeServer(m_path);
    }

    void getStateOnConnect()
    {
        RpcClient client(m_path, nullptr);
        QCOMPARE(client.state().value("state").toString(), QStringLiteral("connecting"));
        QSignalSpy state(&client, &RpcClient::stateChanged);
        Peer peer = accept(client);
        QVERIFY(peer.socket != nullptr);
        QVERIFY(client.isConnected());
        QTRY_COMPARE(client.state().value("state").toString(), QStringLiteral("ready"));
        QCOMPARE(client.state().value("identity").toString(), QStringLiteral("OWNIDENT"));
    }

    void framingAndCallbacksById()
    {
        RpcClient client(m_path, nullptr);
        Peer peer = accept(client);
        QTRY_COMPARE(client.state().value("state").toString(), QStringLiteral("ready"));

        QVariantList results;
        client.call("a", QVariantMap(), [&results](const QVariant &error, const QVariant &value) {
            QVERIFY(error.isNull());
            results << value;
        });
        QVariantMap params;
        params.insert("x", 1);
        client.call("b", params, [&results](const QVariant &, const QVariant &value) { results << value; });
        const QVariantMap first = peer.next();
        const QVariantMap second = peer.next();
        QCOMPARE(first.value("method").toString(), QStringLiteral("a"));
        QCOMPARE(first.value("jsonrpc").toString(), QStringLiteral("2.0"));
        QVERIFY(!first.contains("params"));
        QCOMPARE(second.value("params").toMap().value("x").toInt(), 1);

        QSignalSpy notification(&client, &RpcClient::notification);
        QVariantMap event;
        event.insert("jsonrpc", "2.0");
        event.insert("method", "conversations.events");
        event.insert("params", params);
        // Answers out of order, a notification between them, split mid-line and several per write.
        const QByteArray bytes = line(result(second.value("id").toInt(), "B")) + line(event)
                                 + line(result(first.value("id").toInt(), "A"));
        // An invalid line is skipped.
        peer.send("not json\n" + bytes.left(7));
        QTest::qWait(50);
        QVERIFY(results.isEmpty());
        peer.send(bytes.mid(7));
        QTRY_COMPARE(results.size(), 2);
        QCOMPARE(results, QVariantList() << "B" << "A");
        QCOMPARE(notification.count(), 1);
        QCOMPARE(notification.at(0).at(0).toString(), QStringLiteral("conversations.events"));
        QCOMPARE(notification.at(0).at(1).toMap().value("x").toInt(), 1);
    }

    void pendingCallsFailOnDisconnectThenReconnect()
    {
        RpcClient client(m_path, nullptr);
        Peer peer = accept(client);
        QTRY_COMPARE(client.state().value("state").toString(), QStringLiteral("ready"));

        QVariant failure;
        bool called = false;
        client.call("slow", QVariantMap(), [&](const QVariant &error, const QVariant &) {
            called = true;
            failure = error;
        });
        peer.next();
        QSignalSpy connected(&client, &RpcClient::connectedChanged);
        peer.socket->disconnectFromServer();
        QTRY_VERIFY(called);
        QCOMPARE(failure.toMap().value("code").toInt(), -1);
        QVERIFY(!client.isConnected());
        QCOMPARE(client.state().value("state").toString(), QStringLiteral("connecting"));

        // Reconnects on its own (after 500 ms).
        QTRY_VERIFY_WITH_TIMEOUT(m_server->hasPendingConnections(), 5000);
        QTRY_VERIFY(client.isConnected());
        QVERIFY(connected.count() >= 2);
    }

    void callWhileDisconnectedFailsAtOnce()
    {
        RpcClient client(m_path, nullptr);
        bool called = false;
        client.call("x", QVariantMap(), [&](const QVariant &error, const QVariant &) {
            called = true;
            QCOMPARE(error.toMap().value("code").toInt(), -1);
        });
        QVERIFY(called);
    }

    // The user sees text for the code and reason, never the backend's English message (#71).
    void errorTextFromCodeAndReason()
    {
        QVariantMap error;
        error.insert("code", -32602);
        error.insert("message", "Empty text");
        QCOMPARE(RpcClient::describeError(error), QStringLiteral("Invalid input"));
        QVariantMap data;
        data.insert("reason", "empty");
        error.insert("data", data);
        QCOMPARE(RpcClient::describeError(error), QStringLiteral("The message or file is empty"));
        // An unknown reason: as the code alone.
        data.insert("reason", "from-the-future");
        error.insert("data", data);
        QCOMPARE(RpcClient::describeError(error), QStringLiteral("Invalid input"));
        error.insert("code", -1);
        QCOMPARE(RpcClient::describeError(error), QStringLiteral("Not connected to the backend"));
        error.insert("code", -12345);
        QVERIFY(RpcClient::describeError(error).contains("-12345"));
        QVERIFY(!RpcClient::describeError(error).contains("Empty text"));
    }

    void otherRpcVersionIsAnError()
    {
        RpcClient client(m_path, nullptr);
        Peer peer = accept(client, readyState(RpcClient::RpcVersion + 1));
        QTRY_COMPARE(client.state().value("state").toString(), QStringLiteral("error"));
        QVERIFY(client.state().value("error").toString().contains(QString::number(RpcClient::RpcVersion + 1)));
    }
};

int runRpcClientTests(int argc, char **argv)
{
    TestRpcClient test;
    return QTest::qExec(&test, argc, argv);
}

#include "tst_rpcclient.moc"
