// SPDX-License-Identifier: AGPL-3.0-only
// The QML test (#121, PLAN task 45; after Threesea's tests/pageload): the app's real window and pages on the real
// Silica, with the app's C++ objects, against the fake backend (backend/test/fake-backend.mjs) and without a window
// system (QT_QPA_PLATFORM=minimal). Driver.qml opens every page of Pages.js. Exit code 0 only if Qt and the QML engine
// had nothing to say: every warning counts (a ReferenceError, a TypeError, a binding loop, a failed import).
//
//   tst_pages <qml dir> <fake backend socket>
// Run by scripts/test-pages.sh in the SDK image. Not part of the RPM.
#include <QDir>
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlComponent>
#include <QQmlContext>
#include <QTimer>
#include <QtQml>
#include <cstdio>
#include <unistd.h>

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

namespace {

int problems = 0;
QByteArray currentPage = "start";
QStringList expected; // the current page's `expect` (Pages.js)

// What only this environment says, none of it about the app: no session bus, Secrets daemon, camera, position or
// device configuration here. Keep it short: each entry is something no page could cause.
const char *const environment[] = {
    "D-Bus",
    "XDG_RUNTIME_DIR",
    "secrets daemon",
    "NotificationActions: can't register",
    "defaultServiceProvider::requestService",
    "Focus mode selection is not supported",
};

void onMessage(QtMsgType type, const QMessageLogContext &context, const QString &message)
{
    if (type == QtDebugMsg || type == QtInfoMsg) {
        return;
    }
    const char *category = context.category ? context.category : "";
    // No device configuration: no pixel ratio.
    if (qstrcmp(category, "org.sailfishos.silica.core") == 0 || qstrncmp(category, "org.sailfishos.secrets", 22) == 0) {
        return;
    }
    for (const char *known : environment) {
        if (message.contains(QLatin1String(known))) {
            return;
        }
    }
    for (const QString &known : expected) {
        if (message.contains(known)) {
            return;
        }
    }
    ++problems;
    fprintf(stderr, "FAIL [%s] %s%s%s\n", currentPage.constData(), category, *category ? ": " : "",
            qPrintable(message));
    fflush(stderr);
}

// What the QML reads of main.cpp's QQuickView: only whether the window is up.
class FakeView : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool visible READ visible NOTIFY visibleChanged)
public:
    using QObject::QObject;
    bool visible() const { return true; }
signals:
    void visibleChanged();
};

class Harness : public QObject
{
    Q_OBJECT
public:
    using QObject::QObject;
    Q_INVOKABLE void begin(const QString &page, const QStringList &expect = QStringList())
    {
        currentPage = page.toUtf8();
        expected = expect;
        fprintf(stderr, "page %s\n", currentPage.constData());
        fflush(stderr);
    }
    Q_INVOKABLE void note(const QString &text)
    {
        fprintf(stderr, "     %s\n", qPrintable(text));
    }
    Q_INVOKABLE void finish()
    {
        fprintf(stderr, "%d problem(s)\n", problems);
        fflush(stderr);
        // Not Qt's way out: tearing down Silica's window without a window system can crash, after the result is in.
        _exit(problems > 0 ? 1 : 0);
    }
};

} // namespace

int main(int argc, char *argv[])
{
    qInstallMessageHandler(onMessage);
    QGuiApplication app(argc, argv);
    if (argc < 3) {
        fprintf(stderr, "usage: tst_pages <qml dir> <fake backend socket>\n");
        return 2;
    }
    const QString qmlDir = QDir(QString::fromLocal8Bit(argv[1])).absolutePath();
    const QString socketPath = QString::fromLocal8Bit(argv[2]);
    const QString scratch = QDir::temp().filePath(QStringLiteral("tst_pages"));

    // Every page in qml/pages must be in Pages.js.
    QFile pagesJs(qmlDir + QStringLiteral("/../tests/Pages.js"));
    if (pagesJs.open(QIODevice::ReadOnly)) {
        const QByteArray table = pagesJs.readAll();
        for (const QString &file : QDir(qmlDir + QStringLiteral("/pages")).entryList({QStringLiteral("*.qml")})) {
            if (!table.contains("\"" + file.toUtf8() + "\"")) {
                currentPage = file.toUtf8();
                qWarning("not in Pages.js: add it, so the test opens it");
            }
        }
    }

    // As in main.cpp, without the backend process and the QQuickView.
    qmlRegisterType<ConversationFilter>("harbour.trident", 1, 0, "ConversationFilter");
    qmlRegisterType<MessageModel>("harbour.trident", 1, 0, "MessageModel");
    qmlRegisterType<RpcListModel>("harbour.trident", 1, 0, "RpcListModel");

    QQmlApplicationEngine engine;
    Language language(QDir(scratch).filePath(QStringLiteral("trident.conf")));
    RpcClient rpc(socketPath, &engine);
    ConversationModel conversations(&rpc);
    PasswordStore passwordStore;
    MediaFetcher media(&rpc);
    MediaPreparer mediaPreparer(QDir(scratch).filePath(QStringLiteral("outbox")));
    VoiceRecorder voiceRecorder(QDir(scratch).filePath(QStringLiteral("outbox")));
    NotificationActions notificationActions;
    FakeView appView;
    Harness harness;
    QQmlContext *context = engine.rootContext();
    context->setContextProperty(QStringLiteral("rpc"), &rpc);
    context->setContextProperty(QStringLiteral("appLanguage"), &language);
    context->setContextProperty(QStringLiteral("conversations"), &conversations);
    context->setContextProperty(QStringLiteral("passwordStore"), &passwordStore);
    context->setContextProperty(QStringLiteral("media"), &media);
    context->setContextProperty(QStringLiteral("mediaPreparer"), &mediaPreparer);
    context->setContextProperty(QStringLiteral("notificationActions"), &notificationActions);
    context->setContextProperty(QStringLiteral("voiceRecorder"), &voiceRecorder);
    context->setContextProperty(QStringLiteral("guiApp"), &app);
    context->setContextProperty(QStringLiteral("appView"), &appView);
    context->setContextProperty(QStringLiteral("backend"), static_cast<QObject *>(nullptr));
    context->setContextProperty(QStringLiteral("harness"), &harness);
    context->setContextProperty(QStringLiteral("qmlDir"), QUrl::fromLocalFile(qmlDir).toString());

    engine.load(QUrl::fromLocalFile(qmlDir + QStringLiteral("/harbour-trident.qml")));
    if (engine.rootObjects().isEmpty()) {
        return 2;
    }
    QQmlComponent driverComponent(&engine, QUrl::fromLocalFile(qmlDir + QStringLiteral("/../tests/Driver.qml")));
    QQmlContext driverContext(context);
    driverContext.setContextProperty(QStringLiteral("window"), engine.rootObjects().first());
    QObject *driver = driverComponent.create(&driverContext);
    if (!driver) {
        fprintf(stderr, "%s\n", qPrintable(driverComponent.errorString()));
        return 2;
    }
    rpc.start();
    QTimer::singleShot(15 * 60 * 1000, [] {
        fprintf(stderr, "timed out\n");
        _exit(3);
    });
    return app.exec();
}

#include "main.moc"
