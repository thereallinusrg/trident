// SPDX-License-Identifier: AGPL-3.0-only
// One conversation: messages.page, new messages from messages.events, and messages.sendText.
import QtQuick 2.0
import Sailfish.Silica 1.0

Page {
    id: page

    property string conversationId
    property string name

    ListModel { id: messages }

    function update(message) {
        var item = {
            id: message.id,
            outbound: message.direction === "outbound",
            text: message.type === "text" ? message.text : "[" + message.type + "]",
            createdAt: message.createdAt,
            status: message.status || ""
        }
        for (var i = messages.count - 1; i >= 0; i--) {
            if (messages.get(i).id === item.id) {
                messages.set(i, item)
                return
            }
        }
        messages.append(item)
        list.positionViewAtEnd()
    }

    function reload() {
        rpc.call("messages.page", {conversationId: conversationId}, function (error, result) {
            if (error) {
                console.warn("messages.page failed:", error.message)
                return
            }
            messages.clear()
            for (var i = 0; i < result.length; i++) {
                update(result[i])
            }
        })
    }

    Component.onCompleted: reload()

    Connections {
        target: rpc
        onNotification: {
            if (method === "messages.events" && params.message.conversationId === page.conversationId) {
                page.update(params.message)
            }
        }
    }

    SilicaListView {
        id: list
        anchors {
            top: parent.top
            left: parent.left
            right: parent.right
            bottom: input.top
        }
        clip: true
        model: messages

        header: PageHeader { title: page.name }

        delegate: ListItem {
            contentHeight: bubble.height + Theme.paddingMedium

            Column {
                id: bubble
                x: model.outbound ? parent.width - width - Theme.horizontalPageMargin : Theme.horizontalPageMargin
                width: Math.min(body.implicitWidth, page.width * 0.75)

                Label {
                    id: body
                    width: parent.width
                    wrapMode: Text.Wrap
                    horizontalAlignment: model.outbound ? Text.AlignRight : Text.AlignLeft
                    color: model.outbound ? Theme.highlightColor : Theme.primaryColor
                    text: model.text
                }
                Label {
                    width: parent.width
                    horizontalAlignment: model.outbound ? Text.AlignRight : Text.AlignLeft
                    font.pixelSize: Theme.fontSizeExtraSmall
                    color: Theme.secondaryColor
                    text: Format.formatDate(new Date(model.createdAt), Formatter.TimeValue)
                          + (model.status ? " · " + model.status : "")
                }
            }
        }

        VerticalScrollDecorator {}
    }

    TextField {
        id: input
        anchors.bottom: parent.bottom
        width: parent.width
        placeholderText: qsTr("Message")
        label: qsTr("Message")
        EnterKey.enabled: text.trim() !== ""
        EnterKey.iconSource: "image://theme/icon-m-enter-accept"
        EnterKey.onClicked: {
            var message = text
            text = ""
            rpc.call("messages.sendText", {conversationId: page.conversationId, text: message}, function (error) {
                if (error) {
                    input.text = message
                    console.warn("messages.sendText failed:", error.message)
                }
            })
        }
    }
}
