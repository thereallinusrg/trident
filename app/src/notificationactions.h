// SPDX-License-Identifier: AGPL-3.0-only
// The D-Bus side of our notifications' actions. Lipstick calls these methods on ch.linusrg.trident (sailjail lets
// the app own <OrganizationName>.<ApplicationName>); QML handles the signals (harbour-trident.qml).
// No D-Bus activation file: the backend runs only while the app does, so the app closes its notifications on exit
// and every action reaches a running app.
#pragma once

#include <QObject>
#include <QString>

class NotificationActions : public QObject
{
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "ch.linusrg.trident")
    Q_PROPERTY(bool registered READ isRegistered CONSTANT)

public:
    static const char *const Service;
    static const char *const Path;

    explicit NotificationActions(QObject *parent = nullptr);

    bool isRegistered() const;

public slots:
    // Called by lipstick. `text` is what the user typed into the notification's reply field (appended by lipstick).
    Q_SCRIPTABLE void openConversation(const QString &conversationId);
    Q_SCRIPTABLE void markRead(const QString &conversationId);
    Q_SCRIPTABLE void reply(const QString &conversationId, const QString &text);

signals:
    void openConversationRequested(const QString &conversationId);
    void markReadRequested(const QString &conversationId);
    void replyRequested(const QString &conversationId, const QString &text);

private:
    bool m_registered;
};
