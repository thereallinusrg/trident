// SPDX-License-Identifier: AGPL-3.0-only
// JSON-RPC client for the backend's RPC v1 (backend/rpc-schema/v1.md) over a QLocalSocket.
#pragma once

#include <QHash>
#include <QJSValue>
#include <QLocalSocket>
#include <QObject>
#include <QTimer>
#include <QVariantMap>

#include <functional>

class QJSEngine;

class RpcClient : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool connected READ isConnected NOTIFY connectedChanged)
    // The backend's `State` (getState / state.events). While there is no connection: {state: 'connecting'}.
    Q_PROPERTY(QVariantMap state READ state NOTIFY stateChanged)

public:
    static const int RpcVersion = 1;

    RpcClient(const QString &socketPath, QJSEngine *engine, QObject *parent = nullptr);
    ~RpcClient() override;

    bool isConnected() const;
    QVariantMap state() const;

    // Calls `method`; `callback(error, result)` gets `error` = {code, message} or null.
    Q_INVOKABLE void call(const QString &method, const QVariantMap &params = QVariantMap(),
                          const QJSValue &callback = QJSValue());

    // The user's text for a call's `error`: translated, from its code and `data.reason` (v1.md, Errors).
    // `error.message` is English for the log only (#71).
    Q_INVOKABLE QString errorText(const QVariant &error) const;
    static QString describeError(const QVariant &error);

    // For C++ callers. Unlike QML callbacks, these can't refer to a destroyed page or delegate.
    using NativeCallback = std::function<void(const QVariant &error, const QVariant &result)>;
    void call(const QString &method, const QVariantMap &params, const NativeCallback &callback);

public slots:
    void start();

signals:
    void connectedChanged();
    void stateChanged();
    // Every notification except state.events, which updates `state`.
    void notification(const QString &method, const QVariantMap &params);

private:
    int send(const QString &method, const QVariantMap &params);
    void onConnected();
    void onDisconnected();
    void onReadyRead();
    void handleMessage(const QVariantMap &message);
    void scheduleReconnect();
    void setState(const QVariantMap &state);
    void finish(int id, const QVariant &error, const QVariant &result);

    QString m_socketPath;
    QJSEngine *m_engine;
    QLocalSocket m_socket;
    QTimer m_reconnectTimer;
    int m_reconnectDelay;
    QByteArray m_buffer;
    int m_nextId;
    int m_stateRequest; // id of the getState call after connecting, or 0
    QHash<int, QJSValue> m_callbacks;
    QHash<int, NativeCallback> m_nativeCallbacks;
    QVariantMap m_state;
};
