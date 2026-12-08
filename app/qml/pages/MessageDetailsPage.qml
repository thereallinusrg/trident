// SPDX-License-Identifier: AGPL-3.0-only
// Message details (messages.details): Desktop's details dialog (times, message ID, file, edit history), plus who
// reacted with what. Whisperfish's MessageInfoPage.qml is the layout reference. Updates while shown.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page

    property string conversationId
    property string messageId
    property var details: null
    property string error

    function formatTime(iso) {
        return iso ? Format.formatDate(new Date(iso), Formatter.Timepoint) : ""
    }

    function typeName(type) {
        switch (type) {
        case "text": return qsTr("Text")
        case "image": return qsTr("Photo")
        case "video": return qsTr("Video")
        case "audio": return qsTr("Audio")
        case "file": return qsTr("File")
        case "poll": return qsTr("Poll")
        case "deleted": return qsTr("Deleted message")
        default: return type
        }
    }

    function load() {
        rpc.call("messages.details", {conversationId: conversationId, messageId: messageId}, function (err, result) {
            if (err) {
                error = err.message
                return
            }
            error = ""
            details = result
        })
    }

    Component.onCompleted: load()

    Connections {
        target: rpc
        onNotification: {
            if (method === "messages.events" && params.message.conversationId === page.conversationId
                    && params.message.id === page.messageId) {
                page.load()
            } else if (method === "messages.removed" && params.messageId === page.messageId) {
                page.error = qsTr("The message was deleted from this device")
                page.details = null
            }
        }
    }

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        Column {
            id: column
            width: parent.width

            PageHeader { title: qsTr("Message details") }

            ViewPlaceholder {
                enabled: page.details === null
                text: page.error !== "" ? page.error : ""
            }

            Column {
                width: parent.width
                visible: page.details !== null

                readonly property var d: page.details || ({history: [], reactions: []})

                DetailItem {
                    label: qsTr("Type")
                    value: page.typeName(parent.d.type) + " · " + (parent.d.direction === "outbound" ? qsTr("sent")
                                                                                                   : qsTr("received"))
                }
                DetailItem { label: qsTr("Created"); value: page.formatTime(parent.d.createdAt) }
                DetailItem {
                    visible: !!parent.d.receivedAt
                    label: qsTr("Received")
                    value: page.formatTime(parent.d.receivedAt)
                }
                DetailItem { visible: !!parent.d.sentAt; label: qsTr("Sent"); value: page.formatTime(parent.d.sentAt) }
                DetailItem {
                    visible: !!parent.d.deliveredAt
                    label: qsTr("Delivered")
                    value: page.formatTime(parent.d.deliveredAt)
                }
                DetailItem { visible: !!parent.d.readAt; label: qsTr("Read"); value: page.formatTime(parent.d.readAt) }
                DetailItem {
                    visible: !!parent.d.editedAt
                    label: qsTr("Last edited")
                    value: page.formatTime(parent.d.editedAt)
                }
                DetailItem {
                    visible: !!parent.d.deletedAt
                    label: qsTr("Deleted")
                    value: page.formatTime(parent.d.deletedAt)
                }
                DetailItem { label: qsTr("Message ID"); value: parent.d.idHex || "" }

                DetailItem {
                    visible: !!parent.d.file && !!parent.d.file.name
                    label: qsTr("File name")
                    value: parent.d.file && parent.d.file.name ? parent.d.file.name : ""
                }
                DetailItem {
                    visible: !!parent.d.file
                    label: qsTr("File size")
                    value: parent.d.file ? Format.formatFileSize(parent.d.file.size) : ""
                }
                DetailItem {
                    visible: !!parent.d.file
                    label: qsTr("Media type")
                    value: parent.d.file ? parent.d.file.mediaType : ""
                }

                SectionHeader {
                    visible: parent.d.reactions.length > 0
                    text: qsTr("Reactions")
                }
                Repeater {
                    model: parent.d.reactions
                    DetailItem {
                        label: modelData.emoji
                        value: (modelData.senderIdentity === rpc.state.identity ? qsTr("You")
                                : modelData.senderName || modelData.senderIdentity)
                               + "\n" + page.formatTime(modelData.at)
                    }
                }

                // Every version, the original (at its creation time) up to the current one; newest first like Desktop.
                SectionHeader {
                    visible: parent.d.history.length > 0
                    text: qsTr("Edit history")
                }
                Repeater {
                    model: parent.d.history.slice().reverse()
                    Column {
                        x: Theme.horizontalPageMargin
                        width: parent.width - 2 * Theme.horizontalPageMargin
                        bottomPadding: Theme.paddingMedium

                        Label {
                            textFormat: Text.PlainText
                            width: parent.width
                            font.pixelSize: Theme.fontSizeExtraSmall
                            color: Theme.highlightColor
                            text: page.formatTime(modelData.editedAt)
                        }
                        Label {
                            textFormat: Text.PlainText
                            width: parent.width
                            wrapMode: Text.Wrap
                            font.italic: modelData.text === ""
                            color: Theme.primaryColor
                            text: modelData.text !== "" ? modelData.text : qsTr("No caption")
                        }
                    }
                }
            }
        }

        VerticalScrollDecorator {}
    }
}
