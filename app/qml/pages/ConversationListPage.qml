// SPDX-License-Identifier: AGPL-3.0-only
// conversations.list, kept up to date by conversations.events; newest first, with each chat's picture.
import QtQuick 2.0
import Sailfish.Silica 1.0
import "../components"

Page {
    id: page
    objectName: "chats"   // ContactsPage and ContactPage open chats above this page

    ListModel { id: conversations }

    function preview(message) {
        if (!message) {
            return ""
        }
        var kinds = {image: qsTr("Image"), video: qsTr("Video"), audio: qsTr("Audio"), file: qsTr("File")}
        var text = message.location ? qsTr("Location") + (message.location.label ? ": " + message.location.label : "")
                 : message.type === "text" ? message.text
                 : message.type === "deleted" ? qsTr("Message deleted")
                 : kinds[message.type] ? kinds[message.type] + (message.text ? ": " + message.text : "")
                 : "[" + message.type + "]"
        return message.direction === "outbound" ? qsTr("You: %1").arg(text) : text
    }

    function update(conversation) {
        var item = {
            id: conversation.id,
            name: conversation.name || conversation.identity || "",
            unreadCount: conversation.unreadCount,
            avatarColor: conversation.avatar ? conversation.avatar.color : "",
            avatarInitials: conversation.avatar ? conversation.avatar.initials : "",
            avatarPath: conversation.avatar && conversation.avatar.path ? conversation.avatar.path : "",
            lastUpdate: conversation.lastUpdate || "",
            // For the chat's header, without fetching the list again.
            json: JSON.stringify(conversation),
            preview: preview(conversation.lastMessage)
        }
        for (var i = 0; i < conversations.count; i++) {
            if (conversations.get(i).id === item.id) {
                conversations.remove(i)
                break
            }
        }
        // Like Desktop (conversation-nav/transformers.ts): a conversation that never had a message isn't listed.
        if (item.lastUpdate === "") {
            return
        }
        // ISO timestamps sort as strings.
        var at = 0
        while (at < conversations.count && conversations.get(at).lastUpdate > item.lastUpdate) {
            at++
        }
        conversations.insert(at, item)
    }

    function reload() {
        rpc.call("conversations.list", {}, function (error, result) {
            if (error) {
                console.warn("conversations.list failed:", error.message)
                return
            }
            conversations.clear()
            for (var i = 0; i < result.length; i++) {
                update(result[i])
            }
        })
    }

    Component.onCompleted: reload()

    Connections {
        target: rpc
        onNotification: {
            if (method === "conversations.events") {
                page.update(params.conversation)
            }
        }
        onConnectedChanged: {
            if (rpc.connected) {
                page.reload()
            }
        }
    }

    SilicaListView {
        anchors.fill: parent
        model: conversations

        PullDownMenu {
            MenuItem {
                text: qsTr("Forget saved password")
                visible: passwordStore.saved
                onClicked: passwordStore.forget()
            }
            MenuItem {
                text: qsTr("Linked account")
                onClicked: pageStack.push(Qt.resolvedUrl("AccountPage.qml"))
            }
            MenuItem {
                text: qsTr("New chat")
                onClicked: pageStack.push(Qt.resolvedUrl("ContactsPage.qml"))
            }
        }

        header: PageHeader {
            title: qsTr("Chats")
            description: rpc.state.connection && rpc.state.connection !== "connected" ? rpc.state.connection : ""
        }

        ViewPlaceholder {
            enabled: conversations.count === 0
            text: qsTr("No chats yet")
        }

        delegate: ListItem {
            contentHeight: Theme.itemSizeMedium
            onClicked: pageStack.push(Qt.resolvedUrl("ConversationPage.qml"), {
                conversationId: model.id, name: model.name, conversation: JSON.parse(model.json)})

            Avatar {
                id: avatar
                x: Theme.horizontalPageMargin
                anchors.verticalCenter: parent.verticalCenter
                width: Theme.itemSizeMedium - 2 * Theme.paddingSmall
                color: model.avatarColor
                initials: model.avatarInitials
                path: model.avatarPath
            }

            Column {
                anchors {
                    left: avatar.right
                    right: unread.left
                    leftMargin: Theme.paddingLarge
                    rightMargin: Theme.paddingMedium
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    color: highlighted ? Theme.highlightColor : Theme.primaryColor
                    text: model.name
                }
                Label {
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    color: highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    text: model.preview
                }
            }

            Label {
                id: unread
                anchors {
                    right: parent.right
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                visible: model.unreadCount > 0
                color: Theme.highlightColor
                font.bold: true
                text: model.unreadCount
            }
        }

        VerticalScrollDecorator {}
    }
}
