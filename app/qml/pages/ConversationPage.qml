// SPDX-License-Identifier: AGPL-3.0-only
// One conversation: messages.page, updates from messages.events (conversations.open), and messages.sendText.
// Image messages show their thumbnail (media.fetch) and open ViewImagePage.
import QtQuick 2.5 // autoTransform
import Sailfish.Silica 1.0

Page {
    id: page

    property string conversationId
    property string name

    // Like Desktop's MessageList: read while the user sees the conversation, i.e. this page is on top and the app
    // is in the foreground (not minimized to its cover).
    readonly property bool seen: status === PageStatus.Active && Qt.application.active

    function markRead() {
        if (seen) {
            rpc.call("conversations.markRead", {conversationId: conversationId})
        }
    }

    onSeenChanged: markRead()

    ListModel { id: messages }

    function update(message) {
        var file = message.file || {}
        var item = {
            id: message.id,
            type: message.type,
            outbound: message.direction === "outbound",
            // Text messages: the text; media: the caption.
            text: message.text || (message.type === "text" || message.type === "image" ? "" : "[" + message.type + "]"),
            createdAt: message.createdAt,
            status: message.status || "",
            // ListModel roles must exist with the same type in every item, so files are flattened.
            fileWidth: file.width || 0,
            fileHeight: file.height || 0,
            animated: !!file.animated || file.mediaType === "image/gif",
            sticker: !!file.sticker,
            hasThumbnail: !!file.hasThumbnail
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

    // No callbacks: the page may be gone by the time they'd run.
    function open() {
        rpc.call("conversations.open", {conversationId: conversationId})
        reload()
    }

    Component.onCompleted: open()
    Component.onDestruction: rpc.call("conversations.close", {conversationId: conversationId})

    Connections {
        target: rpc
        onNotification: {
            if (method === "messages.events" && params.message.conversationId === page.conversationId) {
                page.update(params.message)
                if (params.message.direction === "inbound") {
                    page.markRead()
                }
            }
        }
        // A restarted backend knows nothing about this page.
        onConnectedChanged: {
            if (rpc.connected) {
                page.open()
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
            id: item

            readonly property bool isImage: model.type === "image"

            contentHeight: bubble.height + Theme.paddingMedium
            onClicked: {
                if (isImage) {
                    pageStack.push(Qt.resolvedUrl("ViewImagePage.qml"),
                                   {conversationId: page.conversationId, messageId: model.id, animated: model.animated})
                }
            }

            Column {
                id: bubble
                x: model.outbound ? parent.width - width - Theme.horizontalPageMargin : Theme.horizontalPageMargin
                width: item.isImage ? imageLoader.width : Math.min(body.implicitWidth, page.width * 0.75)

                Loader {
                    id: imageLoader
                    active: item.isImage
                    sourceComponent: thumbnail
                }

                Label {
                    id: body
                    width: parent.width
                    visible: text !== ""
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

            Component {
                id: thumbnail

                Item {
                    // Sized from the message's dimensions so the list doesn't jump when the thumbnail arrives.
                    readonly property real maxWidth: page.width * (model.sticker ? 0.4 : 0.65)
                    readonly property real ratio: model.fileWidth > 0 && model.fileHeight > 0
                                                  ? model.fileHeight / model.fileWidth : 0.75
                    readonly property string path: model.hasThumbnail && media.revision >= 0
                                                   ? media.path(page.conversationId, model.id, "thumbnail") : ""

                    width: Math.min(maxWidth, page.height * 0.5 / ratio)
                    height: width * ratio

                    Rectangle {
                        anchors.fill: parent
                        visible: image.status !== Image.Ready && !model.sticker
                        color: Theme.highlightBackgroundColor
                        opacity: Theme.opacityFaint
                    }
                    Image {
                        id: image
                        anchors.fill: parent
                        fillMode: Image.PreserveAspectFit
                        asynchronous: true
                        autoTransform: true
                        sourceSize.width: width
                        source: parent.path !== "" ? "file://" + parent.path : ""
                    }
                    Image {
                        anchors.centerIn: parent
                        visible: image.status !== Image.Ready && !busy.running
                        source: "image://theme/icon-m-image"
                    }
                    BusyIndicator {
                        id: busy
                        anchors.centerIn: parent
                        size: BusyIndicatorSize.Small
                        running: model.hasThumbnail && parent.path === ""
                                 && !(media.revision >= 0 && media.failed(page.conversationId, model.id, "thumbnail"))
                    }
                    Label {
                        anchors {
                            right: parent.right
                            bottom: parent.bottom
                            margins: Theme.paddingSmall
                        }
                        visible: model.animated
                        font.pixelSize: Theme.fontSizeExtraSmall
                        font.bold: true
                        text: "GIF"
                    }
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
