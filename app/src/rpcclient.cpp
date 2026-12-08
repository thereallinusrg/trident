// SPDX-License-Identifier: AGPL-3.0-only
#include "rpcclient.h"

#include <QJSEngine>
#include <QJsonDocument>
#include <QJsonObject>
#include <QtDebug>

namespace {

const int MinReconnectDelay = 500;
const int MaxReconnectDelay = 10000;

QVariantMap rpcError(int code, const QString &message)
{
    QVariantMap error;
    error.insert(QStringLiteral("code"), code);
    error.insert(QStringLiteral("message"), message);
    return error;
}

QVariantMap stateOnly(const QString &name)
{
    QVariantMap state;
    state.insert(QStringLiteral("state"), name);
    return state;
}

} // namespace

RpcClient::RpcClient(const QString &socketPath, QJSEngine *engine, QObject *parent)
    : QObject(parent)
    , m_socketPath(socketPath)
    , m_engine(engine)
    , m_reconnectDelay(MinReconnectDelay)
    , m_nextId(1)
    , m_stateRequest(0)
    , m_state(stateOnly(QStringLiteral("connecting")))
{
    m_reconnectTimer.setSingleShot(true);
    connect(&m_reconnectTimer, &QTimer::timeout, this, &RpcClient::start);
    connect(&m_socket, &QLocalSocket::connected, this, &RpcClient::onConnected);
    connect(&m_socket, &QLocalSocket::disconnected, this, &RpcClient::onDisconnected);
    connect(&m_socket, &QLocalSocket::readyRead, this, &RpcClient::onReadyRead);
    // Qt 5.6 has no QOverload; `error` is overloaded.
    connect(&m_socket,
            static_cast<void (QLocalSocket::*)(QLocalSocket::LocalSocketError)>(&QLocalSocket::error), this,
            [this](QLocalSocket::LocalSocketError) {
                if (m_socket.state() != QLocalSocket::ConnectedState) {
                    scheduleReconnect();
                }
            });
}

// The socket is destroyed after the members declared below it, and a connected QLocalSocket emits `disconnected` from
// its destructor; onDisconnected() would then run on destroyed members (found by app/tests, #73).
RpcClient::~RpcClient()
{
    disconnect(&m_socket, nullptr, this, nullptr);
    m_reconnectTimer.stop();
}

QString RpcClient::errorText(const QVariant &error) const
{
    return describeError(error);
}

QString RpcClient::describeError(const QVariant &error)
{
    const QVariantMap map = error.toMap();
    const QString reason = map.value(QStringLiteral("data")).toMap().value(QStringLiteral("reason")).toString();
    if (reason == QLatin1String("empty")) {
        return tr("The message or file is empty");
    }
    if (reason == QLatin1String("too-long")) {
        return tr("The text or file is too large");
    }
    if (reason == QLatin1String("not-downloaded")) {
        return tr("Download the file first");
    }
    if (reason == QLatin1String("reaction-withdraw-unsupported")) {
        return tr("The recipient's app can't remove reactions. You can still switch between 👍 and 👎.");
    }
    if (reason == QLatin1String("reaction-thumbs-only")) {
        return tr("The recipient's app only supports 👍 and 👎");
    }
    // Unknown reasons: as the code alone.
    const int code = map.value(QStringLiteral("code")).toInt();
    switch (code) {
    case -1:
        return tr("Not connected to the backend");
    case -32000:
        return tr("Not possible right now");
    case -32001:
        return tr("Wrong password");
    case -32002:
        return tr("Not found. It may have been deleted.");
    case -32003:
        return tr("That didn't work. Check the connection and try again.");
    case -32004:
        return tr("The file could not be loaded. Check the connection and try again.");
    case -32005:
        return tr("Not possible for this message or chat");
    case -32602:
        return tr("Invalid input");
    default:
        //: %1: an error number, for bug reports
        return tr("Unexpected error (%1)").arg(code);
    }
}

bool RpcClient::isConnected() const
{
    return m_socket.state() == QLocalSocket::ConnectedState;
}

QVariantMap RpcClient::state() const
{
    return m_state;
}

void RpcClient::start()
{
    if (m_socket.state() == QLocalSocket::UnconnectedState) {
        m_socket.connectToServer(m_socketPath);
    }
}

void RpcClient::call(const QString &method, const QVariantMap &params, const QJSValue &callback)
{
    if (!isConnected()) {
        QJSValue function = callback; // Qt 5.6: QJSValue::call() is not const
        if (function.isCallable()) {
            function.call(QJSValueList() << m_engine->toScriptValue(rpcError(-1, tr("Not connected")))
                                         << QJSValue(QJSValue::NullValue));
        }
        return;
    }
    const int id = send(method, params);
    if (callback.isCallable()) {
        m_callbacks.insert(id, callback);
    }
}

void RpcClient::call(const QString &method, const QVariantMap &params, const NativeCallback &callback)
{
    if (!isConnected()) {
        callback(rpcError(-1, tr("Not connected")), QVariant());
        return;
    }
    m_nativeCallbacks.insert(send(method, params), callback);
}

int RpcClient::send(const QString &method, const QVariantMap &params)
{
    const int id = m_nextId++;
    QJsonObject request;
    request.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    request.insert(QStringLiteral("id"), id);
    request.insert(QStringLiteral("method"), method);
    if (!params.isEmpty()) {
        request.insert(QStringLiteral("params"), QJsonObject::fromVariantMap(params));
    }
    m_socket.write(QJsonDocument(request).toJson(QJsonDocument::Compact) + '\n');
    return id;
}

void RpcClient::onConnected()
{
    m_reconnectDelay = MinReconnectDelay;
    emit connectedChanged();
    m_stateRequest = send(QStringLiteral("getState"), QVariantMap());
}

void RpcClient::onDisconnected()
{
    m_buffer.clear();
    m_stateRequest = 0;
    const QList<int> ids = m_callbacks.keys() + m_nativeCallbacks.keys();
    for (int id : ids) {
        finish(id, rpcError(-1, tr("Disconnected")), QVariant());
    }
    setState(stateOnly(QStringLiteral("connecting")));
    emit connectedChanged();
    scheduleReconnect();
}

void RpcClient::onReadyRead()
{
    m_buffer += m_socket.readAll();
    int end;
    while ((end = m_buffer.indexOf('\n')) != -1) {
        const QByteArray line = m_buffer.left(end);
        m_buffer.remove(0, end + 1);
        QJsonParseError parseError;
        const QJsonDocument document = QJsonDocument::fromJson(line, &parseError);
        if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
            qWarning() << "RpcClient: ignoring invalid line:" << parseError.errorString();
            continue;
        }
        handleMessage(document.object().toVariantMap());
    }
}

void RpcClient::handleMessage(const QVariantMap &message)
{
    if (message.contains(QStringLiteral("method"))) {
        const QString method = message.value(QStringLiteral("method")).toString();
        const QVariantMap params = message.value(QStringLiteral("params")).toMap();
        if (method == QLatin1String("state.events")) {
            setState(params);
        } else {
            emit notification(method, params);
        }
        return;
    }
    const int id = message.value(QStringLiteral("id")).toInt();
    const QVariant error = message.value(QStringLiteral("error"));
    if (id != 0 && id == m_stateRequest) {
        m_stateRequest = 0;
        if (error.isNull()) {
            setState(message.value(QStringLiteral("result")).toMap());
        } else {
            qWarning() << "RpcClient: getState failed:" << error;
        }
        return;
    }
    finish(id, error, message.value(QStringLiteral("result")));
}

void RpcClient::finish(int id, const QVariant &error, const QVariant &result)
{
    if (m_nativeCallbacks.contains(id)) {
        m_nativeCallbacks.take(id)(error, result);
        return;
    }
    if (!m_callbacks.contains(id)) {
        return;
    }
    QJSValue callback = m_callbacks.take(id);
    const bool failed = !error.isNull();
    callback.call(QJSValueList() << (failed ? m_engine->toScriptValue(error) : QJSValue(QJSValue::NullValue))
                                 << (failed ? QJSValue(QJSValue::NullValue) : m_engine->toScriptValue(result)));
}

void RpcClient::scheduleReconnect()
{
    if (!m_reconnectTimer.isActive()) {
        m_reconnectTimer.start(m_reconnectDelay);
        m_reconnectDelay = qMin(m_reconnectDelay * 2, MaxReconnectDelay);
    }
}

void RpcClient::setState(const QVariantMap &state)
{
    QVariantMap next = state;
    const int version = state.value(QStringLiteral("rpcVersion"), RpcVersion).toInt();
    if (version != RpcVersion) {
        next = stateOnly(QStringLiteral("error"));
        next.insert(QStringLiteral("error"),
                    tr("The backend speaks RPC v%1, this app needs v%2.").arg(version).arg(RpcVersion));
    }
    if (next != m_state) {
        m_state = next;
        emit stateChanged();
    }
}
