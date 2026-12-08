// SPDX-License-Identifier: AGPL-3.0-only
// Like Whisperfish's cover: the unread count, then the latest chats (name, last message; never a private chat's),
// fading out at the bottom.
// Before the account is ready, or while offline, the state instead.
import QtQuick 2.6
import Sailfish.Silica 1.0

CoverBackground {
    id: cover

    readonly property bool ready: rpc.state.state === "ready"
    property int unread: 0

    ListModel { id: chats }

    function preview(message) {
        if (!message) {
            return ""
        }
        if (message.type === "deleted") {
            return qsTr("Message deleted")
        }
        var kinds = {image: qsTr("Photo"), video: qsTr("Video"), audio: qsTr("Audio"), file: qsTr("File")}
        var text = message.location ? qsTr("Location") : message.plainText || message.text || kinds[message.type] || ""
        return message.direction === "outbound" ? qsTr("You: %1").arg(text) : text
    }

    // Keeps every listed conversation (for the unread total) and shows the newest first.
    property var all: ({})

    function update(conversation) {
        var next = all
        next[conversation.id] = conversation
        all = next
        refresh()
    }

    function refresh() {
        var list = []
        var total = 0
        for (var id in all) {
            var c = all[id]
            total += c.unreadCount
            // Like the chat list: not archived chats.
            if (c.lastUpdate && c.visibility !== "archived") {
                list.push(c)
            }
        }
        list.sort(function (a, b) { return a.lastUpdate < b.lastUpdate ? 1 : a.lastUpdate > b.lastUpdate ? -1 : 0 })
        unread = total
        chats.clear()
        for (var i = 0; i < Math.min(list.length, 4); i++) {
            chats.append({name: list[i].name || list[i].identity || "", unreadCount: list[i].unreadCount,
                          preview: list[i].private ? qsTr("Private") : preview(list[i].lastMessage)})
        }
    }

    function reload() {
        rpc.call("conversations.list", {}, function (error, result) {
            if (error) {
                return
            }
            var next = {}
            for (var i = 0; i < result.length; i++) {
                next[result[i].id] = result[i]
            }
            cover.all = next
            cover.refresh()
        })
    }

    onReadyChanged: {
        if (ready) {
            reload()
        } else {
            all = {}
            refresh()
        }
    }
    Component.onCompleted: {
        if (ready) {
            reload()
        }
    }

    Connections {
        target: rpc
        onNotification: {
            if (method === "conversations.events" && cover.ready) {
                cover.update(params.conversation)
            }
        }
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
        text: "Trident\n" + (rpc.state.state || "")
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
                    text: model.preview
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
}
