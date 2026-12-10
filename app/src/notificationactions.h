// SPDX-License-Identifier: AGPL-3.0-only
// The D-Bus side of our notifications' actions. Lipstick calls these methods on ch.linusrg.trident (sailjail lets
// the app own <OrganizationName>.<ApplicationName>); QML handles the signals (harbour-trident.qml).
// The same name starts the app by D-Bus activation (`ExecDBus` in the .desktop's [X-Sailjail], task 44): the launcher
// calls show(as), the login unit (systemd/harbour-trident.service) background(). The app closes its notifications on exit,
// so their actions normally reach a running app. show() brings back a window that background mode (#30) kept running
// hidden.
#pragma once

#include <QDBusContext>
#include <QObject>
#include <QSet>
#include <QString>
#include <QStringList>

class NotificationActions : public QObject, protected QDBusContext
{
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "ch.linusrg.trident")
    Q_PROPERTY(bool registered READ isRegistered CONSTANT)

public:
    static const char *const Service;
    static const char *const Path;

    explicit NotificationActions(QObject *parent = nullptr);

    bool isRegistered() const;

    // If another instance owns our name, asks it to show its window and returns true; this one should then exit
    // (Whisperfish's main.rs, dbus_show_app). With background mode the other one may have no window to raise.
    static bool showRunningInstance();

    // Any process on the session bus can call this interface, so reply and markRead act only on a conversation
    // whose notification this app shows (#66). QML calls these as it shows and closes them.
    Q_INVOKABLE void allow(const QString &conversationId);
    Q_INVOKABLE void revoke(const QString &conversationId);

    // The bridge's text limit (MAX_TEXT_MESSAGE_BYTES): a notification reply is never split into several messages.
    static const int MaxReplyBytes = 6000;

public slots:
    // Called by lipstick. `text` is what the user typed into the notification's reply field (appended by lipstick).
    Q_SCRIPTABLE void openConversation(const QString &conversationId);
    // Called by a second launch of the app (showRunningInstance) and by hand with gdbus.
    Q_SCRIPTABLE void show();
    // Called by the launcher (X-Maemo-Method in the .desktop): libcontentaction always passes one string list (the
    // files or URIs to open, empty for an icon tap), so a show() without arguments never matched and the icon did
    // nothing (alpha.15). The arguments are ignored. Threesea's activate(QStringList) has the same shape.
    Q_SCRIPTABLE void show(const QStringList &arguments);
    // Called by the login unit (task 44): start, or keep running, without a window.
    Q_SCRIPTABLE void background();
    // Called by the package's %posttrans (#128) after it stopped a running Trident for an update: start again without
    // a window if background mode is on. Unlike background(), it doesn't need "Start when the phone starts".
    Q_SCRIPTABLE void updated();
    Q_SCRIPTABLE void markRead(const QString &conversationId);
    Q_SCRIPTABLE void reply(const QString &conversationId, const QString &text);

signals:
    // show(), openConversation(), background() or updated() was called: the caller decided about the window (main.cpp).
    void windowDecided();
    void openConversationRequested(const QString &conversationId);
    void showRequested();
    void backgroundRequested();
    void updatedRequested();
    void markReadRequested(const QString &conversationId);
    void replyRequested(const QString &conversationId, const QString &text);

private:
    // The caller's unique bus name and process, for the log: which name lipstick calls from is still to be checked on
    // the device before calls can be restricted to it (#66).
    QString caller() const;
    // True and forgets the conversation if it may be acted on; else logs who tried.
    bool take(const QString &conversationId, const char *action);

    bool m_registered;
    QSet<QString> m_allowed;
};
