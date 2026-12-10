// SPDX-License-Identifier: AGPL-3.0-only
#include "notificationactions.h"

#include <QDBusConnection>
#include <QDBusConnectionInterface>
#include <QDBusError>
#include <QDBusMessage>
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

bool NotificationActions::showRunningInstance()
{
    QDBusConnection bus = QDBusConnection::sessionBus();
    QDBusConnectionInterface *names = bus.interface();
    if (!names || !names->isServiceRegistered(QString::fromLatin1(Service)).value()) {
        return false;
    }
    const QDBusMessage call = QDBusMessage::createMethodCall(QString::fromLatin1(Service), QString::fromLatin1(Path),
                                                             QString::fromLatin1(Service), QStringLiteral("show"));
    const QDBusMessage reply = bus.call(call, QDBus::Block, 5000);
    if (reply.type() == QDBusMessage::ErrorMessage) {
        // Start normally: the other instance may be exiting.
        qWarning() << "NotificationActions: the running instance didn't answer show():" << reply.errorMessage();
        return false;
    }
    return true;
}

void NotificationActions::show()
{
    qInfo() << "NotificationActions: show from" << caller();
    emit windowDecided();
    emit showRequested();
}

void NotificationActions::show(const QStringList &arguments)
{
    if (!arguments.isEmpty())
        qInfo() << "NotificationActions: show ignores its arguments" << arguments;
    show();
}

void NotificationActions::background()
{
    qInfo() << "NotificationActions: background from" << caller();
    emit windowDecided();
    emit backgroundRequested();
}

void NotificationActions::updated()
{
    qInfo() << "NotificationActions: updated from" << caller();
    emit windowDecided();
    emit updatedRequested();
}

QString NotificationActions::caller() const
{
    if (!calledFromDBus()) {
        return QStringLiteral("(not D-Bus)");
    }
    const QString name = message().service();
    QDBusConnectionInterface *bus = connection().interface();
    const uint pid = bus ? bus->servicePid(name).value() : 0;
    return QStringLiteral("%1 (pid %2)").arg(name).arg(pid);
}

void NotificationActions::openConversation(const QString &conversationId)
{
    qInfo() << "NotificationActions: openConversation from" << caller();
    emit windowDecided();
    emit openConversationRequested(conversationId);
}

void NotificationActions::allow(const QString &conversationId)
{
    m_allowed.insert(conversationId);
}

void NotificationActions::revoke(const QString &conversationId)
{
    m_allowed.remove(conversationId);
}

bool NotificationActions::take(const QString &conversationId, const char *action)
{
    if (!m_allowed.remove(conversationId)) {
        qWarning() << "NotificationActions:" << action << "for" << conversationId << "from" << caller()
                   << "ignored: no notification of it is shown";
        return false;
    }
    qInfo() << "NotificationActions:" << action << "from" << caller();
    return true;
}

void NotificationActions::markRead(const QString &conversationId)
{
    if (take(conversationId, "markRead")) {
        emit markReadRequested(conversationId);
    }
}

void NotificationActions::reply(const QString &conversationId, const QString &text)
{
    if (text.trimmed().isEmpty()) {
        return;
    }
    if (text.toUtf8().size() > MaxReplyBytes) {
        qWarning() << "NotificationActions: reply for" << conversationId << "ignored: over" << MaxReplyBytes
                   << "bytes";
        return;
    }
    if (take(conversationId, "reply")) {
        emit replyRequested(conversationId, text);
    }
}
