// SPDX-License-Identifier: AGPL-3.0-only
// The Silica frontend. It starts trident-backend and talks to it over its Unix socket (backend/rpc-schema/v1.md).
#include <QDir>
#include <QGuiApplication>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickView>
#include <QStandardPaths>
#include <QtGlobal>
#include <sailfishapp.h>

#include "backendprocess.h"
#include "mediafetcher.h"
#include "outbox.h"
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
    // ~/.cache/ch.linusrg/trident: Sailjail whitelists it; decrypted media and the outbox go there (rpc-schema/v1.md).
    const QString cacheDir = QStandardPaths::writableLocation(QStandardPaths::CacheLocation);
    QScopedPointer<BackendProcess> backend;
    if (socketPath.isEmpty()) {
        const QString profileDir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
        socketPath = QDir(profileDir).filePath(QStringLiteral("trident.sock"));
        backend.reset(new BackendProcess(SailfishApp::pathTo(QString()).toLocalFile(), profileDir, socketPath,
                                         cacheDir));
        backend->start();
    }

    QScopedPointer<QQuickView> view(SailfishApp::createView());
    RpcClient rpc(socketPath, view->engine());
    PasswordStore passwordStore;
    MediaFetcher media(&rpc);
    Outbox outbox(&rpc, QDir(cacheDir).filePath(QStringLiteral("outbox")));
    view->rootContext()->setContextProperty(QStringLiteral("rpc"), &rpc);
    view->rootContext()->setContextProperty(QStringLiteral("passwordStore"), &passwordStore);
    view->rootContext()->setContextProperty(QStringLiteral("media"), &media);
    view->rootContext()->setContextProperty(QStringLiteral("outbox"), &outbox);
    view->setSource(SailfishApp::pathToMainQml());
    view->show();
    rpc.start();
    const int result = app->exec();
    view.reset(); // before `rpc`, `passwordStore`, `media` and `outbox`, which its QML still refers to
    return result;
}
