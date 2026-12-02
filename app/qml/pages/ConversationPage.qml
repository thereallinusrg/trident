// SPDX-License-Identifier: AGPL-3.0-only
// One conversation: messages.page, updates from messages.events (conversations.open), and messages.sendText.
// Media follow Whisperfish (qml/components/attachment/): images and videos as a cropped thumbnail that opens a viewer,
// audio as an inline player, other files as icon + name that open from Downloads. Locations open in the browser.
import QtQuick 2.5 // autoTransform
import QtMultimedia 5.6
import Sailfish.Silica 1.0
import Sailfish.Pickers 1.0

Page {
    id: page

    property string conversationId
    property string name
    property string type   // Conversation.type; "group" adds Group details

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

    readonly property var shownTypes: ["text", "image", "video", "audio", "file", "deleted"]

    function formatDuration(seconds) {
        var s = Math.round(seconds)
        return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + s % 60
    }

    function update(message) {
        var file = message.file || {}
        var location = message.location
        var item = {
            id: message.id,
            type: message.type,
            outbound: message.direction === "outbound",
            // Text messages: the text; media: the caption; locations: shown as a card instead.
            text: location ? "" : message.text || (shownTypes.indexOf(message.type) >= 0 ? "" : "[" + message.type + "]"),
            createdAt: message.createdAt,
            status: message.status || "",
            senderIdentity: message.senderIdentity || "",
            senderName: message.senderName || message.senderIdentity || "",
            // ListModel roles must exist with the same type in every item, so files and locations are flattened.
            mediaType: file.mediaType || "",
            fileName: file.name || "",
            fileSize: file.size || 0,
            duration: file.duration || 0,
            animated: !!file.animated || file.mediaType === "image/gif",
            sticker: !!file.sticker,
            hasThumbnail: !!file.hasThumbnail,
            hasLocation: !!location,
            lat: location ? location.lat : 0,
            lon: location ? location.lon : 0,
            locationLabel: location && location.label ? location.label : ""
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
            if (method === "conversations.events" && params.conversation.id === page.conversationId) {
                page.name = params.conversation.name || params.conversation.identity || page.name
            }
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
            bottom: composer.top
        }
        clip: true
        model: messages

        header: PageHeader { title: page.name }

        PullDownMenu {
            visible: page.type === "group"
            MenuItem {
                text: qsTr("Group details")
                onClicked: pageStack.push(Qt.resolvedUrl("GroupPage.qml"),
                                          {conversationId: page.conversationId, name: page.name})
            }
        }

        delegate: ListItem {
            id: item

            readonly property bool isVisual: model.type === "image" || model.type === "video"
            // A name for saving: the sender's, or one from the media type.
            readonly property string saveName: model.fileName !== "" ? model.fileName
                                              : model.id + "." + (model.mediaType.split("/")[1] || "bin")

            contentHeight: bubble.height + Theme.paddingMedium
            menu: model.type === "file" || item.isVisual ? saveMenu : null
            onClicked: {
                if (model.type === "image") {
                    pageStack.push(Qt.resolvedUrl("ViewImagePage.qml"), {conversationId: page.conversationId,
                                   messageId: model.id, animated: model.animated, fileName: item.saveName})
                } else if (model.type === "video") {
                    pageStack.push(Qt.resolvedUrl("ViewVideoPage.qml"), {conversationId: page.conversationId,
                                   messageId: model.id, fileName: item.saveName})
                } else if (model.type === "file") {
                    media.save(page.conversationId, model.id, item.saveName, true)
                } else if (model.hasLocation) {
                    Qt.openUrlExternally("https://www.openstreetmap.org/?mlat=" + model.lat + "&mlon=" + model.lon
                                         + "&zoom=15")
                }
            }

            Component {
                id: saveMenu
                ContextMenu {
                    MenuItem {
                        text: qsTr("Save to Downloads")
                        onClicked: media.save(page.conversationId, model.id, item.saveName, false)
                    }
                }
            }

            Column {
                id: bubble
                x: model.outbound ? parent.width - width - Theme.horizontalPageMargin : Theme.horizontalPageMargin
                width: attachment.item ? attachment.width
                                       : Math.min(Math.max(body.implicitWidth, sender.visible ? sender.implicitWidth : 0),
                                                  page.width * 0.75)

                // Whisperfish's SenderNameLabel.qml: small, bold, tinted with a colour from the sender's ID.
                Label {
                    id: sender
                    width: parent.width
                    visible: page.type === "group" && !model.outbound && model.senderName !== ""
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeExtraSmall
                    font.bold: true
                    color: Qt.tint(item.highlighted ? Theme.highlightColor : Theme.primaryColor,
                                   "#" + Qt.md5(model.senderIdentity).substr(0, 6) + "0F")
                    text: model.senderName
                }

                Loader {
                    id: attachment
                    sourceComponent: item.isVisual ? thumbnail
                                   : model.type === "audio" ? audio
                                   : model.type === "file" ? fileRow
                                   : model.hasLocation ? locationCard
                                   : null
                }

                Label {
                    id: body
                    width: parent.width
                    visible: text !== ""
                    wrapMode: Text.Wrap
                    horizontalAlignment: model.outbound ? Text.AlignRight : Text.AlignLeft
                    color: model.outbound ? Theme.highlightColor : Theme.primaryColor
                    font.italic: model.type === "deleted"
                    text: model.type === "deleted" ? qsTr("Message deleted") : model.text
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
                    // Like Whisperfish (AttachmentsLoader.qml): a fixed square, the image cropped to fill it; the
                    // viewer shows all of it. Stickers are smaller and never cropped.
                    readonly property string path: model.hasThumbnail && media.revision >= 0
                                                   ? media.path(page.conversationId, model.id, "thumbnail") : ""

                    width: model.sticker ? Theme.itemSizeExtraLarge * 1.5
                                         : Math.min(2 * Theme.itemSizeExtraLarge, page.width * 0.6)
                    height: width
                    clip: true

                    Rectangle {
                        anchors.fill: parent
                        visible: image.status !== Image.Ready && !model.sticker
                        color: Theme.highlightBackgroundColor
                        opacity: Theme.opacityFaint
                    }
                    Image {
                        id: image
                        anchors.fill: parent
                        fillMode: model.sticker ? Image.PreserveAspectFit : Image.PreserveAspectCrop
                        asynchronous: true
                        autoTransform: true
                        source: parent.path !== "" ? "file://" + parent.path : ""
                    }
                    Image {
                        anchors.centerIn: parent
                        visible: image.status !== Image.Ready && !busy.running && model.type !== "video"
                        source: "image://theme/icon-m-image"
                    }
                    BusyIndicator {
                        id: busy
                        anchors.centerIn: parent
                        size: BusyIndicatorSize.Small
                        running: model.hasThumbnail && parent.path === ""
                                 && !(media.revision >= 0 && media.failed(page.conversationId, model.id, "thumbnail"))
                    }
                    // Whisperfish: a large play icon on videos.
                    HighlightImage {
                        anchors.centerIn: parent
                        visible: model.type === "video"
                        highlighted: item.highlighted
                        source: "image://theme/icon-l-play"
                    }
                    Label {
                        anchors {
                            right: parent.right
                            bottom: parent.bottom
                            margins: Theme.paddingSmall
                        }
                        visible: text !== ""
                        font.pixelSize: Theme.fontSizeExtraSmall
                        font.bold: true
                        text: model.type === "video" ? (model.duration > 0 ? page.formatDuration(model.duration) : "")
                                                     : model.animated ? "GIF" : ""
                    }
                }
            }

            // Whisperfish: AttachmentItemAudio.qml, without the waveform. The file is fetched on the first tap.
            Component {
                id: audio

                Row {
                    width: Math.min(2 * Theme.itemSizeExtraLarge * 1.5, page.width * 0.75)
                    height: Theme.itemSizeMedium
                    spacing: Theme.paddingMedium

                    property bool wanted
                    readonly property string path: wanted && media.revision >= 0
                                                    ? media.path(page.conversationId, model.id, "file") : ""
                    readonly property bool failed: wanted && media.revision >= 0
                                                   && media.failed(page.conversationId, model.id, "file")
                    readonly property bool playing: player.playbackState === MediaPlayer.PlayingState

                    MediaPlayer {
                        id: player
                        source: parent.path !== "" ? "file://" + parent.path : ""
                        autoPlay: true
                    }

                    IconButton {
                        id: playButton
                        width: parent.height
                        height: parent.height
                        icon.source: parent.failed ? "image://theme/icon-m-refresh"
                                   : parent.playing ? "image://theme/icon-m-pause" : "image://theme/icon-m-play"
                        onClicked: {
                            var row = parent
                            if (row.failed) {
                                media.retry(page.conversationId, model.id, "file")
                            } else if (!row.wanted) {
                                row.wanted = true
                            } else if (row.playing) {
                                player.pause()
                            } else {
                                player.play()
                            }
                        }
                        onPressAndHold: player.stop()

                        BusyIndicator {
                            anchors.centerIn: parent
                            size: BusyIndicatorSize.Small
                            running: playButton.parent.wanted && playButton.parent.path === ""
                                     && !playButton.parent.failed
                        }
                    }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width - playButton.width - parent.spacing

                        Label {
                            width: parent.width
                            truncationMode: TruncationMode.Fade
                            text: model.fileName !== "" ? model.fileName : qsTr("Audio")
                        }
                        Label {
                            font.pixelSize: Theme.fontSizeExtraSmall
                            color: Theme.secondaryColor
                            text: player.duration > 0
                                  ? page.formatDuration(player.position / 1000) + " / "
                                    + page.formatDuration(player.duration / 1000)
                                  : model.duration > 0 ? page.formatDuration(model.duration) : ""
                        }
                    }
                }
            }

            // Whisperfish: AttachmentItemFile.qml. Tapping saves to Downloads and opens it there.
            Component {
                id: fileRow

                Row {
                    width: Math.min(2 * Theme.itemSizeExtraLarge * 1.5, page.width * 0.75)
                    height: Theme.itemSizeMedium
                    spacing: Theme.paddingMedium

                    HighlightImage {
                        anchors.verticalCenter: parent.verticalCenter
                        highlighted: item.highlighted
                        source: Theme.iconForMimeType(model.mediaType)
                    }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width - Theme.iconSizeMedium - parent.spacing

                        Label {
                            width: parent.width
                            truncationMode: TruncationMode.Fade
                            text: item.saveName
                        }
                        Label {
                            font.pixelSize: Theme.fontSizeExtraSmall
                            color: Theme.secondaryColor
                            text: Format.formatFileSize(model.fileSize)
                        }
                    }
                }
            }

            // No map tiles (docs/messaging.md); tapping opens OpenStreetMap.
            Component {
                id: locationCard

                Row {
                    width: Math.min(2 * Theme.itemSizeExtraLarge * 1.5, page.width * 0.75)
                    height: Theme.itemSizeMedium
                    spacing: Theme.paddingMedium

                    HighlightImage {
                        anchors.verticalCenter: parent.verticalCenter
                        highlighted: item.highlighted
                        source: "image://theme/icon-m-location"
                    }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width - Theme.iconSizeMedium - parent.spacing

                        Label {
                            width: parent.width
                            wrapMode: Text.Wrap
                            maximumLineCount: 2
                            text: model.locationLabel !== "" ? model.locationLabel : qsTr("Location")
                        }
                        Label {
                            font.pixelSize: Theme.fontSizeExtraSmall
                            color: Theme.secondaryColor
                            text: model.lat.toFixed(5) + ", " + model.lon.toFixed(5)
                        }
                    }
                }
            }
        }

        VerticalScrollDecorator {}
    }

    // Picked {filePath, mimeType} to send with the next message; the text becomes the caption (Whisperfish
    // ChatTextInput.qml).
    property var attachments: []

    function send() {
        var message = input.text
        if (attachments.length > 0) {
            outbox.send(conversationId, attachments, message)
            attachments = []
            input.text = ""
            return
        }
        if (message.trim() === "") {
            return
        }
        input.text = ""
        rpc.call("messages.sendText", {conversationId: page.conversationId, text: message}, function (error) {
            if (error) {
                input.text = message
                console.warn("messages.sendText failed:", error.message)
            }
        })
    }

    Connections {
        target: outbox
        onFailed: {
            if (conversationId === page.conversationId) {
                Notices.show(qsTr("Could not send the attachments"), Notice.Short)
            }
        }
    }

    Component {
        id: picker
        MultiContentPickerDialog {
            title: qsTr("Attach")
            onAccepted: {
                var items = []
                for (var i = 0; i < selectedContent.count; i++) {
                    var item = selectedContent.get(i)
                    items.push({filePath: item.filePath, mimeType: item.mimeType || ""})
                }
                page.attachments = items
            }
        }
    }

    Column {
        id: composer
        anchors.bottom: parent.bottom
        width: parent.width

        // Whisperfish: "%n attachment(s)" above the field; tap to clear.
        BackgroundItem {
            width: parent.width
            height: Theme.itemSizeExtraSmall
            visible: page.attachments.length > 0 || outbox.busy > 0
            enabled: page.attachments.length > 0
            onClicked: page.attachments = []

            Label {
                anchors {
                    left: parent.left
                    leftMargin: Theme.horizontalPageMargin
                    right: sending.left
                    verticalCenter: parent.verticalCenter
                }
                truncationMode: TruncationMode.Fade
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.highlightColor
                text: page.attachments.length > 0
                      ? (page.attachments.length === 1 ? qsTr("1 attachment, tap to remove")
                                                       : qsTr("%1 attachments, tap to remove").arg(page.attachments.length))
                      : qsTr("Sending…")
            }
            BusyIndicator {
                id: sending
                anchors {
                    right: parent.right
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                size: BusyIndicatorSize.ExtraSmall
                running: outbox.busy > 0
            }
        }

        Row {
            width: parent.width

            IconButton {
                id: attach
                anchors.verticalCenter: parent.verticalCenter
                icon.source: "image://theme/icon-m-attach"
                onClicked: pageStack.push(picker)
            }

            TextField {
                id: input
                width: parent.width - attach.width
                placeholderText: page.attachments.length > 0 ? qsTr("Caption") : qsTr("Message")
                label: placeholderText
                EnterKey.enabled: text.trim() !== "" || page.attachments.length > 0
                EnterKey.iconSource: "image://theme/icon-m-enter-accept"
                EnterKey.onClicked: page.send()
            }
        }
    }
}
