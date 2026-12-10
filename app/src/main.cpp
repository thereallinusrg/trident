// SPDX-License-Identifier: AGPL-3.0-only
// The Silica frontend. It starts trident-backend and talks to it over its Unix socket (backend/rpc-schema/v1.md).
#include <QDir>
#include <QGuiApplication>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickView>
#include <QStandardPaths>
#include <QTimer>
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

    // A second launch from a shell while this app runs, e.g. without a window in background mode (#30): show that one
    // instead of starting a second backend on the same profile. The launcher calls show() over D-Bus itself.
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
    // The window is shown by the D-Bus call that started the app (task 44, Threesea's ADR 0010): the launcher's
    // show(), a notification's openConversation(); the login unit's background() asks for none. Sailjail runs only the
    // .desktop's exact Exec line, so a call is the only way to say which. Before QML's handlers, so the window exists
    // when they run. Started without a call (from a shell, or TRIDENT_SOCKET), it shows after a moment.
    QTimer showUnlessDecided;
    showUnlessDecided.setSingleShot(true);
    QObject::connect(&showUnlessDecided, &QTimer::timeout, view.data(), &QQuickView::show);
    QObject::connect(&notificationActions, &NotificationActions::windowDecided, &showUnlessDecided, &QTimer::stop);
    QObject::connect(&notificationActions, &NotificationActions::showRequested, view.data(), &QQuickView::show);
    QObject::connect(&notificationActions, &NotificationActions::openConversationRequested, view.data(),
                     &QQuickView::show);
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
    // Whether the window is up (`appView.visible`): a start in the background quits when it has nothing to do.
    view->rootContext()->setContextProperty(QStringLiteral("appView"), view.data());
    // null with TRIDENT_SOCKET (a backend started elsewhere).
    view->rootContext()->setContextProperty(QStringLiteral("backend"), backend.data());
    view->setSource(SailfishApp::pathToMainQml());
    showUnlessDecided.start(2000);
    rpc.start();
    const int result = app->exec();
    view.reset(); // before `rpc`, `conversations`, `passwordStore`, `media`, `notificationActions` and `voiceRecorder`, which its QML refers to
    return result;
}
