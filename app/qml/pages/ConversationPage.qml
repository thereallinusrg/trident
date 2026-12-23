// SPDX-License-Identifier: AGPL-3.0-only
// One conversation: its messages (MessageModel: conversations.open, messages.page, messages.events), and sending.
// Long press: react (👍 👎, More…), quote, forward, edit, copy, save, delete; what's offered follows the message's
// `can` (RPC v1). Deletes wait for a remorse timer, like the rest of Sailfish.
// Like Whisperfish: a header with the avatar, day separators, sender names in group chats (in the sender's color,
// like Desktop), and the contact's page attached to the right.
// Media follow Whisperfish (qml/components/attachment/): images and videos as a cropped thumbnail that opens a viewer,
// audio as an inline player, other files as icon + name that open from Downloads. Locations open in the browser.
import QtQuick 2.6
import QtMultimedia 5.6
import Sailfish.Silica 1.0
import Nemo.Configuration 1.0
import Sailfish.Pickers 1.0
import harbour.trident 1.0
import "../components"
import "../js/colors.js" as Colors

Page {
    id: page

    property string conversationId
    property string name
    // The RPC `Conversation` from ConversationModel, kept up to date; null until it's there.
    property var conversation: null

    readonly property bool isGroup: conversation !== null && conversation.type === "group"
    readonly property bool darkTheme: Theme.colorScheme === Theme.LightOnDark

    function subtitle() {
        if (conversation === null) {
            return ""
        }
        if (conversation.type === "contact") {
            return conversation.identity || ""
        }
        if (conversation.type === "group" && conversation.memberCount !== undefined) {
            return qsTr("%n member(s)", "", conversation.memberCount)
        }
        return ""
    }

    // The contact's or group's page, attached to the right (Whisperfish: pushAttached). Only for the user's own
    // contacts (contacts.list).
    property var attachedContact: null

    function attachDetails() {
        if (status !== PageStatus.Active || pageStack.nextPage(page)) {
            return
        }
        if (isGroup) {
            pageStack.pushAttached(Qt.resolvedUrl("GroupPage.qml"), {conversationId: conversationId, name: name, chat: page})
        } else if (attachedContact !== null) {
            pageStack.pushAttached(Qt.resolvedUrl("ContactPage.qml"), {contact: attachedContact, chat: page})
        }
    }

    onAttachedContactChanged: attachDetails()
    onIsGroupChanged: attachDetails()

    // For the details page's pull-down (pin, archive, empty, delete), like the chat list's context menu.
    readonly property string visibility: conversation !== null ? conversation.visibility : ""

    function setVisibility(visibility) {
        conversations.setVisibility(conversationId, visibility)
    }

    // For the details pages' pull-down, like the chat list's context menu. A deleted chat leaves for the chat list.
    function emptyChat() {
        conversations.empty(conversationId)
    }

    function deleteChat() {
        draft.value = ""
        conversations.deleteConversation(conversationId)
        pageStack.pop(pageStack.find(function (p) { return p.objectName === "chats" }))
    }

    function loadConversation() {
        var found = conversations.get(conversationId)
        if (found.id === undefined) {
            return
        }
        conversation = found
        name = found.name || found.identity || name
        loadContact()
    }

    function loadContact() {
        if (conversation.type !== "contact" || attachedContact !== null) {
            return
        }
        rpc.call("contacts.get", {identity: conversation.identity}, function (error, result) {
            if (!error && result) {
                page.attachedContact = result
            }
        })
    }

    // Like Desktop's MessageList: read while the user sees the conversation, i.e. this page is on top and the app
    // is in the foreground (not minimized to its cover).
    readonly property bool seen: status === PageStatus.Active && Qt.application.active

    function markRead() {
        if (seen) {
            rpc.call("conversations.markRead", {conversationId: conversationId})
        }
    }

    onSeenChanged: markRead()

    MessageModel {
        id: messages
        client: rpc
        conversationId: page.conversationId
        // Own messages and, at the bottom, everyone's come into view; otherwise a hint (#61).
        onAppended: {
            if (outbound || page.followNew) {
                list.positionViewAtBeginning()
            } else {
                page.newMessages = true
            }
        }
        onTargetLoaded: {
            if (row >= 0) {
                list.positionViewAtIndex(row, ListView.Center)
            } else {
                Notices.show(qsTr("This message could not be found"), Notice.Short)
            }
        }
        onReceived: page.markRead()
        onRemoved: {
            if (messageId === page.editId) {
                page.clearEdit()
            }
        }
        onFailed: Notices.show(message, Notice.Short)
        onSendFailed: {
            input.text = text
            var row = indexOf(quotedMessageId)
            if (row >= 0) {
                var quoted = get(row)
                page.startQuote(quoted.id, quoted.senderName,
                                page.previewText(quoted.type, quoted.hasLocation ? quoted.locationLabel : quoted.text))
            }
            Notices.show(message, Notice.Short)
        }
        onEditFailed: {
            var row = indexOf(messageId)
            if (row >= 0) {
                var edited = get(row)
                page.startEdit(messageId, edited.type, edited.text)
                input.text = text
            }
            Notices.show(message, Notice.Short)
        }
        onFilesSent: {
            page.sending = false
            if (error !== "") {
                Notices.show(error, Notice.Long)
            }
        }
    }

    // At the bottom: new messages scroll into view. Off once the user scrolls up (#61).
    property bool followNew: true
    // A message arrived while scrolled up.
    property bool newMessages

    // The message being quoted in the next text, if any (Desktop: "Quote").
    property string quoteId
    property string quoteSender
    property string quoteText

    // A short text for a message in a quote: its text or caption, else what it is.
    function previewText(type, text) {
        if (type === "deleted") {
            return qsTr("This message was deleted")
        }
        if (text) {
            return text
        }
        switch (type) {
        case "image": return qsTr("Photo")
        case "video": return qsTr("Video")
        case "audio": return qsTr("Audio")
        case "file": return qsTr("File")
        case "poll": return qsTr("Poll")
        default: return ""
        }
    }

    // Tapping an emoji you already reacted with withdraws it, like Desktop. The bridge refuses what the receiver
    // can't take (e.g. withdrawing from an old app) and says why.
    function react(messageId, emoji, ownReactions) {
        messages.react(messageId, emoji, ownReactions.indexOf(emoji) >= 0)
    }

    // The message being edited (Desktop: "Edit"); the text field holds its new text.
    property string editId
    property string editType
    property string editOriginal
    // The draft while editing; it comes back afterwards.
    property string editStash

    function startEdit(messageId, type, text) {
        clearQuote()
        if (editId === "") {
            editStash = input.text
        }
        editId = messageId
        editType = type
        editOriginal = text
        input.text = text
        input.forceActiveFocus()
        input.cursorPosition = input.text.length
    }

    function clearEdit() {
        if (editId !== "") {
            input.text = editStash
            editStash = ""
        }
        editId = ""
        editType = ""
        editOriginal = ""
    }

    function deleteMessage(messageId, forEveryone) {
        messages.deleteMessage(messageId, forEveryone)
    }

    function startQuote(messageId, sender, text) {
        clearEdit()
        quoteId = messageId
        quoteSender = sender
        quoteText = text
        input.forceActiveFocus()
    }

    function clearQuote() {
        quoteId = ""
        quoteSender = ""
        quoteText = ""
    }

    // Loads older pages if needed; MessageModel.targetLoaded then moves there.
    function jumpTo(messageId) {
        followNew = false
        messages.loadUntil(messageId)
    }

    // Desktop's status icons (Material Symbols, Indicator.svelte's helpers.ts): uploading, sent (an envelope),
    // delivered (into the inbox), read (an eye).
    function statusIcon(status) {
        switch (status) {
        case "pending": return "../images/status/file_upload.png"
        case "sent": return "../images/status/mail.png"
        case "delivered": return "../images/status/move_to_inbox.png"
        case "read": return "../images/status/visibility.png"
        default: return ""
        }
    }

    // The loaded image messages, oldest first, for the gallery (ViewImagePage); `index` is `messageId`'s.
    function images(messageId) {
        var list = []
        var index = 0
        for (var i = messages.count - 1; i >= 0; i--) {
            var m = messages.get(i)
            if (m.type !== "image") {
                continue
            }
            if (m.id === messageId) {
                index = list.length
            }
            list.push({messageId: m.id, animated: m.animated,
                       fileName: m.fileName !== "" ? m.fileName : m.id + "." + (m.mediaType.split("/")[1] || "jpg")})
        }
        return {images: list, index: index}
    }

    function formatDuration(seconds) {
        var s = Math.round(seconds)
        return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + s % 60
    }

    Component.onCompleted: loadConversation()
    // The only Component.onDestruction (see onStatusChanged below): Qt 5.6 refuses a second one and the page doesn't load.
    Component.onDestruction: {
        saveDraft()
        if (recording) {
            voiceRecorder.cancel()
        }
    }

    Connections {
        target: conversations
        onConversationChanged: {
            if (conversationId === page.conversationId) {
                page.loadConversation()
            }
        }
    }

    // Fixed above the messages, so it doesn't scroll away (Whisperfish: ConversationPage.qml, pageHeader).
    PageHeader {
        id: header
        anchors.top: parent.top
        title: page.name
        description: page.subtitle()
        // Leave room for the avatar on the left (Whisperfish: ConversationPageHeader.qml).
        leftMargin: headerAvatar.width + 2 * Theme.horizontalPageMargin
        // Room for the verification dots right of the name; the ID below stays at the edge.
        rightMargin: verificationDots.visible ? Theme.horizontalPageMargin + verificationDots.width + Theme.paddingMedium
                                              : Theme.horizontalPageMargin
        descriptionRightMargin: Theme.horizontalPageMargin

        VerificationDots {
            id: verificationDots
            anchors {
                right: parent.right
                rightMargin: Theme.horizontalPageMargin
                verticalCenter: parent.top
                verticalCenterOffset: header.topMargin + header.titleHeight / 2
            }
            visible: page.attachedContact !== null
            level: page.attachedContact !== null ? page.attachedContact.verification : ""
        }

        Avatar {
            id: headerAvatar
            x: Theme.horizontalPageMargin
            anchors.verticalCenter: parent.verticalCenter
            width: Theme.itemSizeSmall
            visible: page.conversation !== null
            color: page.conversation && page.conversation.avatar ? page.conversation.avatar.color : ""
            initials: page.conversation && page.conversation.avatar ? page.conversation.avatar.initials : ""
            path: page.conversation && page.conversation.avatar && page.conversation.avatar.path
                  ? page.conversation.avatar.path : ""

            MouseArea {
                anchors.fill: parent
                enabled: page.attachedContact !== null || page.isGroup
                onClicked: pageStack.navigateForward()
            }
        }
    }

    SilicaListView {
        id: list
        anchors {
            top: header.bottom
            left: parent.left
            right: parent.right
            bottom: quoteBar.top
        }
        clip: true
        model: messages
        // Newest at the bottom, like Whisperfish (MessagesView.qml) and Messages: a chat opens at its newest message,
        // older pages go in at the top without moving the view, and the keyboard keeps the last message in view.
        verticalLayoutDirection: ListView.BottomToTop

        onAtYEndChanged: {
            if (atYEnd) {
                page.followNew = true
                page.newMessages = false
            }
        }
        onMovementEnded: page.followNew = atYEnd

        // At the top in this layout: shown while an older page loads.
        footer: Item {
            width: list.width
            height: messages.loadingOlder ? olderBusy.height + 2 * Theme.paddingMedium : 0
            BusyIndicator {
                id: olderBusy
                anchors.centerIn: parent
                size: BusyIndicatorSize.Small
                running: messages.loadingOlder
            }
        }

        // The day above its oldest message (Whisperfish: MessagesView.qml, atSectionBoundary); a ListView section
        // header would go below it in this layout.
        delegate: Column {
            width: list.width

            // The oldest loaded message is in view: load the page before it (#57).
            Component.onCompleted: {
                if (index === messages.count - 1) {
                    messages.loadOlder()
                }
            }

            Label {
                textFormat: Text.PlainText
                visible: model.firstOfDay
                x: Theme.horizontalPageMargin
                width: list.width - 2 * Theme.horizontalPageMargin
                height: implicitHeight + Theme.paddingLarge
                verticalAlignment: Text.AlignBottom
                horizontalAlignment: Text.AlignHCenter
                font.pixelSize: Theme.fontSizeExtraSmall
                color: Theme.highlightColor
                text: appLanguage.day(new Date(model.day))
            }

            ListItem {
                id: message
                width: parent.width

                readonly property bool isVisual: model.type === "image" || model.type === "video"
                // A name for saving: the sender's, or one from the media type.
                readonly property string saveName: model.fileName !== "" ? model.fileName
                                                  : model.id + "." + (model.mediaType.split("/")[1] || "bin")

                // For the reaction buttons, which sit in a Repeater with its own `model`.
                readonly property string msgId: model.id
                readonly property var ownReactions: model.ownReactions
                readonly property string reactMode: model.canReact
                readonly property var reactionGroups: model.reactions

                // Whisperfish and the Messages app: each message on its own background, except stickers and a few emoji
                // alone, which stand by themselves.
                readonly property bool bare: model.sticker || (model.bigEmoji && !model.hasQuote)
                readonly property real pad: Theme.paddingMedium
                contentHeight: bubble.height + 2 * pad + Theme.paddingSmall
                // Only the bubble lights up when pressed, not the whole row (as Whisperfish's MessageDelegate.qml does).
                highlightedColor: "transparent"
                readonly property bool canSave: model.type === "file" || isVisual || model.type === "audio"
                // Every message has Details.
                menu: messageMenu
                      ? messageMenu : null
                onClicked: {
                    if (model.type === "image") {
                        var gallery = page.images(model.id)
                        pageStack.push(Qt.resolvedUrl("ViewImagePage.qml"), {conversationId: page.conversationId,
                                       images: gallery.images, index: gallery.index})
                    } else if (model.type === "video") {
                        pageStack.push(Qt.resolvedUrl("ViewVideoPage.qml"), {conversationId: page.conversationId,
                                       messageId: model.id, fileName: message.saveName})
                    } else if (model.type === "file") {
                        media.save(page.conversationId, model.id, message.saveName, true)
                    } else if (model.hasLocation) {
                        Qt.openUrlExternally("https://www.openstreetmap.org/?mlat=" + model.lat + "&mlon=" + model.lon
                                             + "&zoom=15")
                    }
                }

                Component {
                    id: messageMenu
                    ContextMenu {
                        id: contextMenu

                        // Desktop's quick reactions, cut to 👍 👎 (docs/messaging.md); More… only where any emoji works.
                        Row {
                            visible: model.canReact !== "none"
                            x: Theme.horizontalPageMargin
                            height: Theme.itemSizeSmall

                            Repeater {
                                model: ["👍", "👎"]
                                BackgroundItem {
                                    width: Theme.itemSizeMedium
                                    height: parent.height
                                    highlighted: down || message.ownReactions.indexOf(modelData) >= 0
                                    onClicked: {
                                        page.react(message.msgId, modelData, message.ownReactions)
                                        contextMenu.close()
                                    }

                                    Label {
                                        textFormat: Text.PlainText
                                        anchors.centerIn: parent
                                        font.pixelSize: Theme.fontSizeLarge
                                        text: modelData
                                    }
                                }
                            }
                            IconButton {
                                visible: message.reactMode === "emoji"
                                height: parent.height
                                icon.source: "image://theme/icon-m-add"
                                onClicked: {
                                    contextMenu.close()
                                    pageStack.push(Qt.resolvedUrl("ReactionPage.qml"), {
                                        conversationId: page.conversationId, messageId: message.msgId,
                                        ownReactions: message.ownReactions})
                                }
                            }
                        }
                        MenuItem {
                            visible: model.canQuote
                            text: qsTr("Quote")
                            onClicked: page.startQuote(model.id, model.senderName,
                                                       page.previewText(model.type, model.hasLocation ? model.locationLabel
                                                                                                      : model.text))
                        }
                        MenuItem {
                            visible: model.canForward
                            text: qsTr("Forward")
                            onClicked: pageStack.push(Qt.resolvedUrl("ForwardDialog.qml"),
                                                      {conversationId: page.conversationId, messageId: model.id})
                        }
                        MenuItem {
                            visible: model.text !== ""
                            text: qsTr("Copy")
                            onClicked: Clipboard.text = model.text
                        }
                        MenuItem {
                            visible: message.canSave
                            text: qsTr("Save to Downloads")
                            onClicked: media.save(page.conversationId, model.id, message.saveName, false)
                        }
                        MenuItem {
                            text: qsTr("Details")
                            onClicked: pageStack.push(Qt.resolvedUrl("MessageDetailsPage.qml"),
                                                      {conversationId: page.conversationId, messageId: model.id})
                        }
                        MenuItem {
                            // A location is text upstream, but shown as a card here.
                            visible: model.canEdit && !model.hasLocation
                            text: qsTr("Edit")
                            onClicked: page.startEdit(model.id, model.type, model.text)
                        }
                        // Desktop's delete dialog: "Delete for Everyone" (within 6 hours) and "Delete from This Device".
                        MenuItem {
                            visible: model.canDeleteForEveryone
                            text: qsTr("Delete for everyone")
                            onClicked: {
                                var id = message.msgId
                                message.remorseAction(qsTr("Deleting for everyone"), function () { page.deleteMessage(id, true) })
                            }
                        }
                        MenuItem {
                            visible: model.canDeleteForMe
                            text: qsTr("Delete from this device")
                            onClicked: {
                                var id = message.msgId
                                message.remorseAction(qsTr("Deleting"), function () { page.deleteMessage(id, false) })
                            }
                        }
                    }
                }

                BubbleBackground {
                    visible: !message.bare
                    x: bubble.x - message.pad
                    y: bubble.y - message.pad
                    width: bubble.width + 2 * message.pad
                    height: bubble.height + 2 * message.pad
                    outbound: model.outbound
                    highlighted: message.highlighted
                }

                Column {
                    id: bubble
                    x: model.outbound ? parent.width - width - Theme.horizontalPageMargin - message.pad
                                      : Theme.horizontalPageMargin + message.pad
                    y: message.pad
                    // The item's own width: the Loader's follows it a moment later, which Qt 5.6 reported as a binding loop.
                    width: attachment.item ? attachment.item.width
                                           : Math.min(Math.max(bodyWidth.implicitWidth, quote.implicitWidth, reactionRow.chipsWidth,
                                                               timeRow.implicitWidth,
                                                               senderLabel.visible ? senderLabel.implicitWidth : 0),
                                                      page.width * 0.75 - 2 * message.pad)

                    // Group chats: who sent it, in their color (Desktop: Sender.svelte).
                    Label {
                        id: senderLabel
                        textFormat: Text.PlainText
                        visible: page.isGroup && !model.outbound
                        width: parent.width
                        truncationMode: TruncationMode.Fade
                        font.pixelSize: Theme.fontSizeExtraSmall
                        font.bold: true
                        color: Colors.shade(model.senderColor, page.darkTheme, Theme.secondaryHighlightColor)
                        text: model.senderName
                    }

                    // The quoted message (Whisperfish: QuotedMessagePreview.qml); tapping it shows it in the list.
                    BackgroundItem {
                        id: quote
                        visible: model.hasQuote
                        width: parent.width
                        height: visible ? quoteColumn.height + Theme.paddingSmall : 0
                        implicitWidth: visible ? Math.max(quoteSenderLabel.implicitWidth, quoteTextWidth.implicitWidth)
                                                 + 2 * Theme.paddingMedium : 0
                        enabled: model.quoteId !== ""
                        onClicked: page.jumpTo(model.quoteId)

                        // See bodyWidth.
                        Text {
                            id: quoteTextWidth
                            textFormat: Text.PlainText
                            visible: false
                            font: quoteTextLabel.font
                            text: quoteTextLabel.text
                        }

                        Rectangle {
                            width: Theme.paddingSmall / 2
                            height: quoteColumn.height
                            color: Theme.secondaryHighlightColor
                        }
                        Column {
                            id: quoteColumn
                            x: Theme.paddingMedium
                            width: parent.width - x

                            Label {
                                id: quoteSenderLabel
                                textFormat: Text.PlainText
                                width: parent.width
                                visible: text !== ""
                                truncationMode: TruncationMode.Fade
                                font.pixelSize: Theme.fontSizeExtraSmall
                                font.bold: true
                                color: Theme.secondaryHighlightColor
                                text: model.quoteSender
                            }
                            Label {
                                id: quoteTextLabel
                                textFormat: Text.PlainText
                                width: parent.width
                                wrapMode: Text.Wrap
                                maximumLineCount: 2
                                elide: Text.ElideRight
                                font.pixelSize: Theme.fontSizeExtraSmall
                                font.italic: model.quoteId === ""
                                color: Theme.secondaryColor
                                text: model.quoteText
                            }
                        }
                    }

                    Loader {
                        id: attachment
                        sourceComponent: message.isVisual ? thumbnail
                                       : model.type === "audio" ? audio
                                       : model.type === "file" ? fileRow
                                       : model.hasLocation ? locationCard
                                       : null
                    }

                    Label {
                        id: body
                        readonly property bool styled: model.html !== "" && model.type !== "deleted"
                        width: parent.width
                        visible: text !== ""
                        wrapMode: Text.Wrap
                        horizontalAlignment: model.outbound ? Text.AlignRight : Text.AlignLeft
                        color: model.outbound ? Theme.highlightColor : Theme.primaryColor
                        linkColor: model.outbound ? Theme.primaryColor : Theme.highlightColor
                        font.italic: model.type === "deleted"
                        // Whisperfish: a few emoji alone are shown large.
                        font.pixelSize: model.bigEmoji ? Theme.fontSizeHuge : Theme.fontSizeMedium
                        textFormat: styled ? Text.StyledText : Text.PlainText
                        text: model.type === "deleted" ? qsTr("Message deleted") : styled ? model.html : model.text
                        onLinkActivated: Qt.openUrlExternally(link)
                    }
                    // The body's natural width, for the bubble. Not body.implicitWidth: on Qt 5.6 a wrapped label's
                    // implicitWidth changes once the bubble sets its width, which re-ran the bubble's width binding
                    // ("Binding loop detected for property width"). Invisible items take no space in the Column.
                    Text {
                        id: bodyWidth
                        visible: false
                        font: body.font
                        textFormat: body.textFormat
                        text: body.text
                    }
                    // Reactions grouped by emoji, own ones highlighted; tapping one adds or withdraws your own.
                    Flow {
                        id: reactionRow
                        visible: message.reactionGroups.length > 0
                        width: parent.width
                        layoutDirection: model.outbound ? Qt.RightToLeft : Qt.LeftToRight
                        spacing: Theme.paddingSmall
                        // Flow has no useful implicitWidth (and it's read-only in Qt 5.6): the sum of its chips.
                        readonly property real chipsWidth: {
                            var sum = 0
                            for (var i = 0; i < reactionRepeater.count; i++) {
                                var chip = reactionRepeater.itemAt(i)
                                sum += (chip ? chip.width : 0) + spacing
                            }
                            return sum
                        }

                        Repeater {
                            id: reactionRepeater
                            model: message.reactionGroups
                            BackgroundItem {
                                width: chipLabel.implicitWidth + 2 * Theme.paddingSmall
                                height: chipLabel.implicitHeight + Theme.paddingSmall
                                enabled: message.reactMode !== "none"
                                highlighted: down || modelData.own
                                onClicked: page.react(message.msgId, modelData.emoji, message.ownReactions)

                                Label {
                                    id: chipLabel
                                    textFormat: Text.PlainText
                                    anchors.centerIn: parent
                                    font.pixelSize: Theme.fontSizeSmall
                                    text: modelData.emoji + (modelData.count > 1 ? " " + modelData.count : "")
                                }
                            }
                        }
                    }

                    // Time, edited, and Desktop's status icon; read is highlighted.
                    Row {
                        id: timeRow
                        anchors.right: model.outbound ? parent.right : undefined
                        spacing: Theme.paddingSmall

                        Label {
                            id: timeLabel
                            anchors.verticalCenter: parent.verticalCenter
                            font.pixelSize: Theme.fontSizeExtraSmall
                            color: Theme.secondaryColor
                            textFormat: Text.StyledText
                            // Upstream knows no upload progress, only the state (Desktop: a progress overlay while
                            // syncing); resuming a failed upload is a TODO there (DESK-961).
                            text: (model.outbound && model.fileState === "syncing" ? qsTr("Uploading…") + " · "
                                   : model.outbound && model.fileState === "failed"
                                     ? "<font color=\"" + Theme.errorColor + "\">" + qsTr("Upload failed") + "</font> · " : "")
                                  + Format.formatDate(new Date(model.createdAt), Formatter.TimeValue)
                                  + (model.edited ? " · " + qsTr("edited") : "")
                        }
                        HighlightImage {
                            readonly property string icon: model.outbound ? page.statusIcon(model.status) : ""
                            anchors.verticalCenter: parent.verticalCenter
                            visible: icon !== ""
                            source: icon
                            width: timeLabel.font.pixelSize
                            height: width
                            sourceSize.width: width
                            sourceSize.height: height
                            color: model.status === "read" ? Theme.highlightColor : Theme.secondaryColor
                        }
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
                            highlighted: message.highlighted
                            source: "image://theme/icon-l-play"
                        }
                        Label {
                            textFormat: Text.PlainText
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
                        id: audioRow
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
                            // Not `parent`: a MediaPlayer has none, so that was the Row's (the Loader).
                            source: audioRow.path !== "" ? "file://" + audioRow.path : ""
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
                                textFormat: Text.PlainText
                                width: parent.width
                                truncationMode: TruncationMode.Fade
                                text: model.fileName !== "" ? model.fileName : qsTr("Audio")
                            }
                            Label {
                                textFormat: Text.PlainText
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
                            highlighted: message.highlighted
                            source: Theme.iconForMimeType(model.mediaType)
                        }
                        Column {
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - Theme.iconSizeMedium - parent.spacing

                            Label {
                                textFormat: Text.PlainText
                                width: parent.width
                                truncationMode: TruncationMode.Fade
                                text: message.saveName
                            }
                            Label {
                                textFormat: Text.PlainText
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
                            highlighted: message.highlighted
                            source: "image://theme/icon-m-location"
                        }
                        Column {
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - Theme.iconSizeMedium - parent.spacing

                            Label {
                                textFormat: Text.PlainText
                                width: parent.width
                                wrapMode: Text.Wrap
                                maximumLineCount: 2
                                text: model.locationLabel !== "" ? model.locationLabel : qsTr("Location")
                            }
                            Label {
                                textFormat: Text.PlainText
                                font.pixelSize: Theme.fontSizeExtraSmall
                                color: Theme.secondaryColor
                                text: model.lat.toFixed(5) + ", " + model.lon.toFixed(5)
                            }
                        }
                    }
                }
            }
        }

        VerticalScrollDecorator {}
    }

    // A message arrived while scrolled up: jumps to the newest (#61).
    BackgroundItem {
        id: newMessagesHint
        anchors {
            bottom: list.bottom
            bottomMargin: Theme.paddingMedium
            horizontalCenter: parent.horizontalCenter
        }
        width: hintRow.width + 2 * Theme.paddingLarge
        height: Theme.itemSizeExtraSmall
        visible: page.newMessages
        onClicked: {
            page.newMessages = false
            page.followNew = true
            list.positionViewAtBeginning()
        }

        Rectangle {
            anchors.fill: parent
            z: -1
            radius: Theme.paddingSmall
            color: Theme.rgba(Theme.highlightBackgroundColor, Theme.highlightBackgroundOpacity)
        }
        Row {
            id: hintRow
            anchors.centerIn: parent
            spacing: Theme.paddingSmall
            Icon {
                anchors.verticalCenter: parent.verticalCenter
                width: Theme.iconSizeSmall
                height: width
                source: "image://theme/icon-m-down"
            }
            Label {
                textFormat: Text.PlainText
                anchors.verticalCenter: parent.verticalCenter
                font.pixelSize: Theme.fontSizeSmall
                text: qsTr("New messages")
            }
        }
    }

    // The message being quoted, above the text field (Desktop's compose bar quote).
    Item {
        id: quoteBar
        anchors.bottom: composer.top
        width: parent.width
        readonly property bool editing: page.editId !== ""
        height: visible ? quoteBarColumn.height + Theme.paddingMedium : 0
        visible: page.quoteId !== "" || editing
        clip: true

        Rectangle {
            x: Theme.horizontalPageMargin
            width: Theme.paddingSmall / 2
            height: quoteBarColumn.height
            color: Theme.highlightColor
        }
        Column {
            id: quoteBarColumn
            x: Theme.horizontalPageMargin + Theme.paddingMedium
            width: parent.width - x - cancelQuote.width

            Label {
                textFormat: Text.PlainText
                width: parent.width
                truncationMode: TruncationMode.Fade
                font.pixelSize: Theme.fontSizeExtraSmall
                font.bold: true
                color: Theme.highlightColor
                text: quoteBar.editing ? qsTr("Edit message") : page.quoteSender
            }
            Label {
                textFormat: Text.PlainText
                width: parent.width
                wrapMode: Text.Wrap
                maximumLineCount: 2
                elide: Text.ElideRight
                font.pixelSize: Theme.fontSizeExtraSmall
                color: Theme.secondaryColor
                text: quoteBar.editing ? page.previewText(page.editType, page.editOriginal) : page.quoteText
            }
        }
        IconButton {
            id: cancelQuote
            anchors {
                right: parent.right
                verticalCenter: quoteBarColumn.verticalCenter
            }
            icon.source: "image://theme/icon-m-clear"
            onClicked: {
                page.clearQuote()
                page.clearEdit()
            }
        }
    }

    // The compose bar (Whisperfish: ChatTextInput.qml): a text area that grows up to three lines' worth, then
    // scrolls; Enter makes a new line, the button sends (or applies an edit).
    readonly property bool canSend: input.text.trim() !== "" || (editId !== "" && editType !== "text")

    // Files being prepared (MediaPreparer) or handed to the backend; the attach button shows it.
    property bool sending
    property var outgoing: []
    property var prepared: []
    property int pending
    // Picked files waiting for this page to be on top again, to open SendFilesDialog.
    property var picked: null
    // Recording a voice message (#37; Whisperfish: ChatTextInput.qml): the input shows the time, the attach button
    // cancels, the send button sends. voiceRecorder is shared by all chats; this is whether this one records.
    property bool recording: false

    function startRecording() {
        recording = true
        recording = voiceRecorder.start()
    }

    function cancelRecording() {
        recording = false
        voiceRecorder.cancel()
    }

    function sendRecording() {
        recording = false
        var path = voiceRecorder.stop()
        if (path === "") {
            Notices.show(qsTr("Too short to send"), Notice.Short)
            return
        }
        sendFiles([{path: path, fileName: path.split("/").pop(), caption: "", sendAsFile: false}])
    }

    Connections {
        target: voiceRecorder
        onFailed: {
            if (page.recording) {
                page.recording = false
                Notices.show(message, Notice.Long)
            }
        }
    }

    // The only onStatusChanged: Qt 5.6 refuses a second handler for the same signal ("Property value set multiple
    // times"), Qt 5.15 accepts it.
    onStatusChanged: {
        if (status === PageStatus.Active) {
            activated.restart()
        }
    }

    // Changing the page stack inside onStatusChanged made Qt 5.6 report a binding loop on `status`; do it right after
    // (Qt.callLater needs Qt 5.8).
    Timer {
        id: activated
        interval: 0
        onTriggered: {
            page.attachDetails()
            if (page.status === PageStatus.Active && page.picked !== null) {
                var files = page.picked
                page.picked = null
                var dialog = pageStack.push(Qt.resolvedUrl("SendFilesDialog.qml"), {files: files})
                dialog.accepted.connect(function () { page.sendFiles(dialog.result) })
            }
        }
    }

    // [{path, fileName, caption, sendAsFile}] from SendFilesDialog.
    function sendFiles(files) {
        if (files.length === 0 || sending) {
            return
        }
        sending = true
        outgoing = files
        prepared = []
        pending = files.length
        for (var i = 0; i < files.length; i++) {
            mediaPreparer.prepare(conversationId + "/" + i, files[i].path, files[i].sendAsFile)
        }
    }

    function filePrepared(index, file) {
        var next = prepared
        var entry = {}
        for (var key in file) {
            entry[key] = file[key]
        }
        if (outgoing[index].caption !== "") {
            entry.caption = outgoing[index].caption
        }
        next[index] = entry
        prepared = next
        if (--pending > 0) {
            return
        }
        messages.sendFiles(prepared)
    }

    Connections {
        target: mediaPreparer
        onPrepared: {
            var parts = requestId.split("/")
            if (parts[0] === page.conversationId && page.sending) {
                page.filePrepared(parseInt(parts[1], 10), file)
            }
        }
        onFailed: {
            if (requestId.split("/")[0] === page.conversationId && page.sending) {
                page.sending = false
                Notices.show(message, Notice.Long)
            }
        }
    }

    Component {
        id: pickerDialog
        MultiContentPickerDialog {
            title: qsTr("Send files")
            onAccepted: {
                var items = []
                for (var i = 0; i < selectedContent.count; i++) {
                    var item = selectedContent.get(i)
                    items.push({path: item.filePath, fileName: item.fileName || item.filePath.split("/").pop(),
                                mediaType: item.mimeType || ""})
                }
                page.picked = items
            }
        }
    }

    function send() {
        if (!canSend) {
            return
        }
        if (editId !== "") {
            var edit = {id: editId, type: editType, original: editOriginal, text: input.text}
            clearEdit()
            if (edit.text === edit.original) {
                return
            }
            messages.edit(edit.id, edit.text)
            return
        }
        var text = input.text
        var quotedMessageId = quoteId
        input.text = ""
        clearQuote()
        messages.sendText(text, quotedMessageId)
    }

    // The unsent text survives leaving the chat and restarts, per chat (Whisperfish keeps drafts too). Not while
    // editing a message: that text isn't a draft.
    ConfigurationValue {
        id: draft
        key: "/apps/harbour-trident/drafts/" + page.conversationId
        defaultValue: ""
    }

    function saveDraft() {
        var text = editId === "" ? input.text : editStash
        if (text.trim() === "") {
            draft.value = ""
        } else if (draft.value !== text) {
            draft.value = text
        }
    }

    Timer {
        id: draftTimer
        interval: 1000
        onTriggered: page.saveDraft()
    }


    Item {
        id: composer
        anchors.bottom: parent.bottom
        width: parent.width
        height: Math.max(input.height, Theme.itemSizeMedium)

        // The buttons sit on the center of the input's last line. Below that line, a TextArea without label has
        // 2 × paddingSmall (Silica's TextBase); half a line is its textVerticalCenterOffset minus the top margins.
        readonly property real lastLineCenter: 2 * Theme.paddingSmall
                                               + input.textVerticalCenterOffset - input.textTopMargin
                                               - input.textTopPadding

        // A voice message, the current position, the camera and files.
        Item {
            id: attachMenu
            property bool open: false
            anchors {
                horizontalCenter: attachButton.horizontalCenter
                bottom: attachButton.top
            }
            width: attachButton.width
            height: attachColumn.height + 2 * Theme.paddingSmall
            z: 1
            enabled: open
            opacity: open ? 1 : 0
            visible: opacity > 0

            Behavior on opacity { FadeAnimator {} }

            Rectangle {
                anchors.fill: parent
                radius: width / 4
                color: Theme.rgba(Theme.highlightDimmerColor, 0.9)
            }

            Column {
                id: attachColumn
                y: Theme.paddingSmall
                width: parent.width

                IconButton {
                    anchors.horizontalCenter: parent.horizontalCenter
                    icon.source: "image://theme/icon-m-mic"
                    onClicked: {
                        attachMenu.open = false
                        page.startRecording()
                    }
                }
                IconButton {
                    anchors.horizontalCenter: parent.horizontalCenter
                    icon.source: "image://theme/icon-m-location"
                    onClicked: {
                        attachMenu.open = false
                        pageStack.push(Qt.resolvedUrl("LocationDialog.qml"), {conversationId: page.conversationId})
                    }
                }
                // Take a photo or video and send it (Whisperfish: ChatTextInput.qml's cameraButton).
                IconButton {
                    anchors.horizontalCenter: parent.horizontalCenter
                    icon.source: "image://theme/icon-m-camera"
                    onClicked: {
                        attachMenu.open = false
                        pageStack.push(Qt.resolvedUrl("CameraPage.qml"), {chat: page})
                    }
                }
                IconButton {
                    anchors.horizontalCenter: parent.horizontalCenter
                    icon.source: "image://theme/icon-m-attach"
                    onClicked: {
                        attachMenu.open = false
                        pageStack.push(pickerDialog)
                    }
                }
            }
        }

        IconButton {
            id: attachButton
            anchors {
                left: parent.left
                leftMargin: Theme.horizontalPageMargin - Theme.paddingMedium
                verticalCenter: parent.bottom
                verticalCenterOffset: -composer.lastLineCenter
            }
            enabled: page.editId === "" && !page.sending
            // Opens the attachment buttons above it (Whisperfish: ChatTextInput.qml's moreButton); while recording,
            // cancels the recording.
            icon.source: page.recording ? "image://theme/icon-m-cancel" : "image://theme/icon-m-add"
            icon.opacity: page.sending ? 0 : 1
            icon.rotation: attachMenu.open ? 45 : 0
            onClicked: {
                if (page.recording) {
                    page.cancelRecording()
                } else {
                    attachMenu.open = !attachMenu.open
                }
            }

            BusyIndicator {
                anchors.centerIn: parent
                size: BusyIndicatorSize.Small
                running: page.sending
            }
        }

        TextArea {
            id: input
            anchors {
                left: attachButton.right
                right: sendButton.left
                bottom: parent.bottom
            }
            readonly property real maxHeight: 3 * Theme.itemSizeLarge
            // Not raised to a minimum: the extra height would go between the text and its line.
            height: Math.min(implicitHeight, maxHeight)
            font.pixelSize: Theme.fontSizeSmall
            placeholderText: qsTr("Message")
            labelVisible: false
            textRightMargin: 0
            focusOutBehavior: FocusBehavior.KeepFocus
            visible: !page.recording
            Component.onCompleted: text = draft.value
            onTextChanged: draftTimer.restart()
        }

        Row {
            anchors {
                left: attachButton.right
                leftMargin: Theme.paddingMedium
                verticalCenter: attachButton.verticalCenter
            }
            spacing: Theme.paddingMedium
            visible: page.recording

            Icon {
                anchors.verticalCenter: parent.verticalCenter
                source: "image://theme/icon-m-mic"
                color: Theme.errorColor
            }
            Label {
                textFormat: Text.PlainText
                anchors.verticalCenter: parent.verticalCenter
                readonly property int seconds: Math.floor(voiceRecorder.duration / 1000)
                text: Math.floor(seconds / 60) + ":" + (seconds % 60 < 10 ? "0" : "") + seconds % 60
                color: Theme.highlightColor
            }
        }

        IconButton {
            id: sendButton
            anchors {
                right: parent.right
                rightMargin: Theme.horizontalPageMargin - Theme.paddingMedium
                verticalCenter: parent.bottom
                verticalCenterOffset: -composer.lastLineCenter
            }
            enabled: page.canSend || page.recording
            icon.source: page.editId !== "" ? "image://theme/icon-m-accept" : "image://theme/icon-m-send"
            onClicked: page.recording ? page.sendRecording() : page.send()
        }
    }
}
