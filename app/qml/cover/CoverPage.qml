// SPDX-License-Identifier: AGPL-3.0-only
// Like Whisperfish's cover: the unread count, then the latest chats (name, last message; never a private chat's),
// fading out at the bottom.
// Before the account is ready, or while offline, the state instead.
// The cover action shows the connection as the app icon in a colour, like Whisperfish's connected/disconnected
// action. Colours agreed with the maintainer on 2026-12-09; the icons are app/icons/status/ (scripts/render-icons.sh).
import QtQuick 2.6
import Sailfish.Silica 1.0
import harbour.trident 1.0

CoverBackground {
    id: cover

    readonly property bool ready: rpc.state.state === "ready"
    readonly property int unread: conversations.unreadCount
    // A system dialog (device removed, update required, …) waits for an answer (harbour-trident.qml).
    property bool dialogWaiting
    signal openRequested()

    // green: connected. yellow: on its way (starting, unlocking, connecting). red: not receiving and something needs
    // attention (offline, error, backend failed, a dialog). grey: not linked or locked.
    readonly property string level: {
        if ((backend && backend.failed) || rpc.state.state === "error" || dialogWaiting) {
            return "red"
        }
        switch (rpc.state.state) {
        case "unlinked":
        case "linking":
        case "locked":
            return "grey"
        case "ready":
            return rpc.state.connection === "connected" ? "green"
                 : rpc.state.connection === "disconnected" ? "red" : "yellow"
        default:
            return "yellow"
        }
    }
    // What the icon shows: green and grey at once; yellow and red only once they have lasted 10 s, so a reconnect
    // (Wi-Fi to mobile data) doesn't flash.
    property string shownLevel: level

    onLevelChanged: {
        if (level === "green" || level === "grey" || level === shownLevel) {
            levelDelay.stop()
            shownLevel = level
        } else if (!levelDelay.running) {
            levelDelay.start()
        }
    }

    Timer {
        id: levelDelay
        interval: 10000
        onTriggered: cover.shownLevel = cover.level
    }

    // Like the chat list: not archived chats; here newest first, pinned or not. The Repeater shows the first four.
    ConversationFilter {
        id: chats
        source: conversations
        byTime: true
    }

    function stateText(state) {
        switch (state) {
        case "locked": return qsTr("Locked")
        case "unlocking": return qsTr("Unlocking")
        case "unlinked": return qsTr("Not linked")
        case "linking": return qsTr("Linking")
        case "error": return qsTr("Error")
        default: return qsTr("Starting")
        }
    }

    function preview(message) {
        if (!message || !message.type) {
            return ""
        }
        if (message.type === "deleted") {
            return qsTr("Message deleted")
        }
        var kinds = {image: qsTr("Photo"), video: qsTr("Video"), audio: qsTr("Audio"), file: qsTr("File"),
                     poll: qsTr("Poll")}
        var text = message.location ? qsTr("Location") : message.plainText || message.text || kinds[message.type] || ""
        return message.direction === "outbound" ? qsTr("You: %1").arg(text) : text
    }

    // Not ready, or offline: say so instead.
    Label {
        textFormat: Text.PlainText
        anchors.centerIn: parent
        visible: !cover.ready
        width: parent.width - 2 * Theme.paddingLarge
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: Theme.secondaryColor
        text: "Trident\n" + stateText(rpc.state.state)
    }

    Column {
        id: content
        visible: cover.ready
        x: Theme.paddingLarge
        y: Theme.paddingLarge
        width: parent.width - 2 * Theme.paddingLarge
        spacing: Theme.paddingSmall

        Row {
            spacing: Theme.paddingMedium
            Label {
                id: count
                textFormat: Text.PlainText
                font.pixelSize: Theme.fontSizeHuge
                text: cover.unread
            }
            Label {
                textFormat: Text.PlainText
                anchors.verticalCenter: count.verticalCenter
                width: cover.width - count.width - 2 * Theme.paddingLarge - Theme.paddingMedium
                wrapMode: Text.Wrap
                maximumLineCount: 2
                font.pixelSize: Theme.fontSizeExtraSmall
                color: Theme.secondaryColor
                text: rpc.state.connection === "disconnected" ? qsTr("Offline")
                      : rpc.state.connection && rpc.state.connection !== "connected" ? qsTr("Connecting")
                      : qsTr("Unread message(s)", "", cover.unread)
            }
        }

        Repeater {
            model: chats
            Column {
                width: parent.width
                visible: index < 4
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeExtraSmall
                    color: model.unreadCount > 0 ? Theme.highlightColor : Theme.primaryColor
                    text: model.name
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeTiny
                    color: Theme.secondaryColor
                    text: model.isPrivate ? qsTr("Private") : cover.preview(model.lastMessage)
                }
            }
        }
    }

    OpacityRampEffect {
        sourceItem: content
        direction: OpacityRamp.TopToBottom
        offset: 0.6
        slope: 2.5
        enabled: chats.count > 2
    }

    CoverActionList {
        CoverAction {
            iconSource: Qt.resolvedUrl("icons/" + cover.shownLevel + ".png")
            onTriggered: cover.openRequested()
        }
    }
}
