// SPDX-License-Identifier: AGPL-3.0-only
#include "notificationactions.h"

#include <QDBusConnection>
#include <QDBusError>
#include <QDebug>

const char *const NotificationActions::Service = "ch.linusrg.trident";
const char *const NotificationActions::Path = "/ch/linusrg/trident";

NotificationActions::NotificationActions(QObject *parent)
    : QObject(parent), m_registered(false)
{
    QDBusConnection bus = QDBusConnection::sessionBus();
    if (!bus.registerObject(QString::fromLatin1(Path), this, QDBusConnection::ExportScriptableSlots)) {
        qWarning() << "NotificationActions: can't register the object:" << bus.lastError().message();
        return;
    }
    if (!bus.registerService(QString::fromLatin1(Service))) {
        // Another instance runs, or sailjail refused the name: notifications still show, their actions do nothing.
        qWarning() << "NotificationActions: can't own" << Service << bus.lastError().message();
        return;
    }
    m_registered = true;
}

bool NotificationActions::isRegistered() const
{
    return m_registered;
}

void NotificationActions::openConversation(const QString &conversationId)
{
    emit openConversationRequested(conversationId);
}

void NotificationActions::markRead(const QString &conversationId)
{
    emit markReadRequested(conversationId);
}

void NotificationActions::reply(const QString &conversationId, const QString &text)
{
    emit replyRequested(conversationId, text);
}
