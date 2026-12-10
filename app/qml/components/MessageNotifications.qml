// SPDX-License-Identifier: AGPL-3.0-only
// Sailfish notifications for new messages (RPC `notifications.events`). Upstream decides whether a message notifies
// (mute and mention settings); like Desktop, nothing shows while the app is in front. One notification per chat:
// the latest message, the unread count as item count, and actions Open, Mark as read and Reply (lipstick calls
// `notificationActions` over D-Bus). The layout follows Whisperfish (harbour-whisperfish-main.qml).
// Read on any device (unread count 0): the chat's notification goes. The app closes all of them when it exits, since
// their actions need it running (src/notificationactions.h).
// `reflected`: another device received the message (#133); shown unless Settings turned that off.
import QtQuick 2.6
import Sailfish.Silica 1.0
import Nemo.Configuration 1.0
import Nemo.Notifications 1.0

Item {
    id: manager

    // `openConversation(conversationId)`: the window shows the chat.
    signal openRequested(string conversationId)

    // conversationId → {notification, messageId}
    property var shown: ({})

    // SettingsPage.qml: "Also when your phone got it first".
    ConfigurationValue {
        id: notifyReflected
        key: "/apps/harbour-trident/notifyReflected"
        defaultValue: true
    }

    function typeText(type) {
        switch (type) {
        case "image": return qsTr("Photo")
        case "video": return qsTr("Video")
        case "audio": return qsTr("Audio")
        case "file": return qsTr("File")
        case "poll": return qsTr("Poll")
        default: return qsTr("New message")
        }
    }

    function bodyText(event) {
        var text = event.kind === "delete" ? qsTr("This message was deleted")
                 : event.body === undefined ? typeText(event.messageType)
                 : event.body === "" ? qsTr("New message")   // a private chat
                 : event.body
        return event.senderName ? qsTr("%1: %2").arg(event.senderName).arg(text) : text
    }

    function action(name, displayName, method, args, input) {
        var remote = {
            name: name,
            displayName: displayName,
            service: "ch.linusrg.trident",
            path: "/ch/linusrg/trident",
            iface: "ch.linusrg.trident",
            method: method,
            arguments: args
        }
        if (input) {
            remote.input = {label: qsTr("Reply"), editable: true}
        }
        return remote
    }

    function show(event) {
        var entry = shown[event.conversationId]
        if (event.kind !== "new" && (!entry || entry.messageId !== event.messageId)) {
            return // Desktop: edits and deletes only update a notification that still shows that message
        }
        if (Qt.application.active) {
            return // Desktop: `ignore: 'if-focused'`
        }
        if (event.reflected && notifyReflected.value !== true) {
            return
        }
        var notification = entry ? entry.notification : notificationComponent.createObject(manager)
        var body = bodyText(event)
        notification.category = event.silent || event.kind !== "new" ? "harbour-trident-message-quiet"
                                                                      : "harbour-trident-message"
        notification.summary = event.conversationName
        notification.body = body
        notification.previewSummary = event.silent || event.kind !== "new" ? "" : event.conversationName
        notification.previewBody = event.silent || event.kind !== "new" ? "" : body
        notification.itemCount = Math.max(event.unreadCount, 1)
        notification.timestamp = new Date()
        var id = [event.conversationId]
        // Mark as read has no D-Bus target, so lipstick only signals it to this notification (actionInvoked): an action
        // whose D-Bus service is the app's own makes lipstick show the app as launching, a tile that waits ~15 s for a
        // window (#66). Reply needs D-Bus: without a target lipstick drops the typed text (tried on the Jolla).
        notification.conversationId = event.conversationId
        notification.remoteActions = [
            action("default", qsTr("Open"), "openConversation", id),
            {name: "markRead", displayName: qsTr("Mark as read")},
            action("reply", qsTr("Reply"), "reply", id, true)
        ]
        notification.publish()
        notificationActions.allow(event.conversationId)
        var next = shown
        next[event.conversationId] = {notification: notification, messageId: event.messageId}
        shown = next
    }

    function reply(conversationId, text) {
        if (text.trim() === "") {
            return
        }
        rpc.call("messages.sendText", {conversationId: conversationId, text: text}, function (error) {
            if (error) {
                console.warn("Reply failed:", error.message)
                // The notification is still there: let its Reply work again.
                if (manager.shown[conversationId]) {
                    notificationActions.allow(conversationId)
                }
                replyFailed.body = qsTr("Your reply was not sent: %1").arg(rpc.errorText(error))
                replyFailed.publish()
                return
            }
            // Answering means having read it, like replying from Desktop's open chat.
            rpc.call("conversations.markRead", {conversationId: conversationId})
        })
    }

    function close(conversationId) {
        notificationActions.revoke(conversationId)
        var entry = shown[conversationId]
        if (!entry) {
            return
        }
        entry.notification.close()
        entry.notification.destroy()
        var next = shown
        delete next[conversationId]
        shown = next
    }

    function closeAll() {
        for (var id in shown) {
            notificationActions.revoke(id)
            shown[id].notification.close()
        }
        shown = {}
        // Also any left from a run that crashed.
        var stale = leftovers.notifications()
        for (var i = 0; i < stale.length; i++) {
            stale[i].close()
        }
    }

    Component {
        id: notificationComponent
        Notification {
            property string conversationId
            appName: "Trident"
            appIcon: "harbour-trident"
            onActionInvoked: {
                console.log("Notification action", name, "for", conversationId)
                if (name === "markRead") {
                    rpc.call("conversations.markRead", {conversationId: conversationId})
                }
            }
        }
    }

    Notification {
        id: leftovers
        appName: "Trident"
    }

    Notification {
        id: replyFailed
        appName: "Trident"
        appIcon: "harbour-trident"
        category: "harbour-trident-message"
        summary: qsTr("Reply failed")
        previewSummary: summary
        previewBody: body
    }

    Component.onCompleted: closeAll()
    Component.onDestruction: closeAll()

    Connections {
        target: rpc
        onNotification: {
            if (method === "notifications.events") {
                manager.show(params)
            } else if (method === "conversations.events" && params.conversation.unreadCount === 0) {
                manager.close(params.conversation.id)
            }
        }
    }

    Connections {
        target: notificationActions
        onOpenConversationRequested: manager.openRequested(conversationId)
        onMarkReadRequested: rpc.call("conversations.markRead", {conversationId: conversationId})
        // NotificationActions already dropped empty, overlong and unexpected replies.
        onReplyRequested: manager.reply(conversationId, text)
    }
}
