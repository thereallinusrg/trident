// SPDX-License-Identifier: AGPL-3.0-only
// The Silica frontend. It starts trident-backend and talks to it over its Unix socket (backend/rpc-schema/v1.md).
#include <QDir>
#include <QGuiApplication>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickView>
#include <QStandardPaths>
#include <QtQml>
#include <QtGlobal>
#include <sailfishapp.h>

#include "backendprocess.h"
#include "conversationmodel.h"
#include "language.h"
#include "mediafetcher.h"
#include "mediapreparer.h"
#include "messagemodel.h"
#include "notificationactions.h"
#include "passwordstore.h"
#include "rpcclient.h"
#include "rpclistmodel.h"
#include "voicerecorder.h"

int main(int argc, char *argv[])
{
    QScopedPointer<QGuiApplication> app(SailfishApp::application(argc, argv));
    // Must match [X-Sailjail] in harbour-trident.desktop: the data dir is ~/.local/share/<org>/<app>, and the
    // backend uses it as its profile dir. OrganizationName is a reverse domain name (sailjail-permissions).
    app->setOrganizationName(QStringLiteral("ch.linusrg"));
    app->setApplicationName(QStringLiteral("trident"));
    app->setApplicationVersion(QStringLiteral(APP_VERSION));

    // A second launch, e.g. from the launcher while background mode (#30) keeps this app running without a window:
    // show that one instead of starting a second backend on the same profile.
    if (NotificationActions::showRunningInstance()) {
        return 0;
    }

    // The language chosen in Settings, else the phone's. In ~/.config/ch.linusrg/trident/, which Sailjail allows
    // (QSettings' default, ~/.config/ch.linusrg/trident.conf, is outside it).
    Language language(QDir(QStandardPaths::writableLocation(QStandardPaths::AppConfigLocation))
                          .filePath(QStringLiteral("trident.conf")));
    language.install(app.data(), SailfishApp::pathTo(QStringLiteral("translations")).toLocalFile());

    // TRIDENT_SOCKET: connect to a backend started elsewhere instead of starting one (development).
    QString socketPath = QString::fromLocal8Bit(qgetenv("TRIDENT_SOCKET")); // Qt 5.6: no qEnvironmentVariable
    QScopedPointer<BackendProcess> backend;
    // ~/.cache/ch.linusrg/trident: Sailjail whitelists it; decrypted media and the outbox go there (rpc-schema/v1.md).
    const QString cacheDir = QStandardPaths::writableLocation(QStandardPaths::CacheLocation);
    if (socketPath.isEmpty()) {
        const QString profileDir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
        socketPath = QDir(profileDir).filePath(QStringLiteral("trident.sock"));
        backend.reset(new BackendProcess(SailfishApp::pathTo(QString()).toLocalFile(), profileDir, socketPath,
                                         cacheDir));
        backend->start();
    }

    qmlRegisterType<ConversationFilter>("harbour.trident", 1, 0, "ConversationFilter");
    qmlRegisterType<MessageModel>("harbour.trident", 1, 0, "MessageModel");
    qmlRegisterType<RpcListModel>("harbour.trident", 1, 0, "RpcListModel");

    QScopedPointer<QQuickView> view(SailfishApp::createView());
    RpcClient rpc(socketPath, view->engine());
    ConversationModel conversations(&rpc);
    PasswordStore passwordStore;
    MediaFetcher media(&rpc);
    MediaPreparer mediaPreparer(QDir(cacheDir).filePath(QStringLiteral("outbox")));
    VoiceRecorder voiceRecorder(QDir(cacheDir).filePath(QStringLiteral("outbox")));
    NotificationActions notificationActions;
    view->rootContext()->setContextProperty(QStringLiteral("rpc"), &rpc);
    view->rootContext()->setContextProperty(QStringLiteral("appLanguage"), &language);
    view->rootContext()->setContextProperty(QStringLiteral("conversations"), &conversations);
    view->rootContext()->setContextProperty(QStringLiteral("passwordStore"), &passwordStore);
    view->rootContext()->setContextProperty(QStringLiteral("media"), &media);
    view->rootContext()->setContextProperty(QStringLiteral("mediaPreparer"), &mediaPreparer);
    view->rootContext()->setContextProperty(QStringLiteral("notificationActions"), &notificationActions);
    view->rootContext()->setContextProperty(QStringLiteral("voiceRecorder"), &voiceRecorder);
    // For background mode (#30): QML sets quitOnLastWindowClosed from the setting.
    view->rootContext()->setContextProperty(QStringLiteral("guiApp"), app.data());
    // null with TRIDENT_SOCKET (a backend started elsewhere).
    view->rootContext()->setContextProperty(QStringLiteral("backend"), backend.data());
    view->setSource(SailfishApp::pathToMainQml());
    view->show();
    rpc.start();
    const int result = app->exec();
    view.reset(); // before `rpc`, `conversations`, `passwordStore`, `media`, `notificationActions` and `voiceRecorder`, which its QML refers to
    return result;
}
