// SPDX-License-Identifier: AGPL-3.0-only
// The Silica frontend. It starts trident-backend and talks to it over its Unix socket (backend/rpc-schema/v0.md).
#include <QDir>
#include <QGuiApplication>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickView>
#include <QStandardPaths>
#include <QtGlobal>
#include <sailfishapp.h>

#include "backendprocess.h"
#include "passwordstore.h"
#include "rpcclient.h"

int main(int argc, char *argv[])
{
    QScopedPointer<QGuiApplication> app(SailfishApp::application(argc, argv));
    // Must match [X-Sailjail] in harbour-trident.desktop: the data dir is ~/.local/share/<org>/<app>, and the
    // backend uses it as its profile dir. OrganizationName is a reverse domain name (sailjail-permissions).
    app->setOrganizationName(QStringLiteral("ch.linusrg"));
    app->setApplicationName(QStringLiteral("trident"));

    // TRIDENT_SOCKET: connect to a backend started elsewhere instead of starting one (development).
    QString socketPath = QString::fromLocal8Bit(qgetenv("TRIDENT_SOCKET")); // Qt 5.6: no qEnvironmentVariable
    QScopedPointer<BackendProcess> backend;
    if (socketPath.isEmpty()) {
        const QString profileDir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
        socketPath = QDir(profileDir).filePath(QStringLiteral("trident.sock"));
        backend.reset(new BackendProcess(SailfishApp::pathTo(QString()).toLocalFile(), profileDir, socketPath));
        backend->start();
    }

    QScopedPointer<QQuickView> view(SailfishApp::createView());
    RpcClient rpc(socketPath, view->engine());
    PasswordStore passwordStore;
    view->rootContext()->setContextProperty(QStringLiteral("rpc"), &rpc);
    view->rootContext()->setContextProperty(QStringLiteral("passwordStore"), &passwordStore);
    view->setSource(SailfishApp::pathToMainQml());
    view->show();
    rpc.start();
    const int result = app->exec();
    view.reset(); // before `rpc` and `passwordStore`, which its QML still refers to
    return result;
}
