// SPDX-License-Identifier: AGPL-3.0-only
// The Silica frontend. It talks to trident-backend over its Unix socket (backend/rpc-schema/v0.md).
#include <QDir>
#include <QGuiApplication>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickView>
#include <QStandardPaths>
#include <QtGlobal>
#include <sailfishapp.h>

#include "rpcclient.h"

int main(int argc, char *argv[])
{
    QScopedPointer<QGuiApplication> app(SailfishApp::application(argc, argv));
    // Must match [X-Sailjail] in harbour-trident.desktop: the data dir is ~/.local/share/<org>/<app>, and the
    // backend uses it as its profile dir. OrganizationName is a reverse domain name (sailjail-permissions).
    app->setOrganizationName(QStringLiteral("ch.linusrg"));
    app->setApplicationName(QStringLiteral("trident"));

    QString socketPath = QString::fromLocal8Bit(qgetenv("TRIDENT_SOCKET")); // Qt 5.6: no qEnvironmentVariable
    if (socketPath.isEmpty()) {
        socketPath = QDir(QStandardPaths::writableLocation(QStandardPaths::AppDataLocation))
                         .filePath(QStringLiteral("trident.sock"));
    }

    QScopedPointer<QQuickView> view(SailfishApp::createView());
    RpcClient rpc(socketPath, view->engine());
    view->rootContext()->setContextProperty(QStringLiteral("rpc"), &rpc);
    view->setSource(SailfishApp::pathToMainQml());
    view->show();
    rpc.start();
    const int result = app->exec();
    view.reset(); // before `rpc`, which its QML still refers to
    return result;
}
