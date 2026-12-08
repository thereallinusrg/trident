// SPDX-License-Identifier: AGPL-3.0-only
// One conversation: messages.page, updates from messages.events (conversations.open), and messages.sendText.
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
import "../components"
import "../js/colors.js" as Colors

Page {
    id: page

    property string conversationId
    property string name
    // The RPC `Conversation`, if the opener has it; else fetched. Kept up to date from conversations.events.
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

    // For the details page's pull-down (pin, archive), like the chat list's context menu.
    readonly property string visibility: conversation !== null ? conversation.visibility : ""

    function setVisibility(visibility) {
        rpc.call("conversations.setVisibility", {conversationId: conversationId, visibility: visibility},
                 function (error) {
            if (error) {
                Notices.show(error.message, Notice.Short)
            }
        })
    }

    function loadConversation() {
        if (conversation === null) {
            rpc.call("conversations.list", {}, function (error, result) {
                if (error) {
                    return
                }
                for (var i = 0; i < result.length; i++) {
                    if (result[i].id === page.conversationId) {
                        page.conversation = result[i]
                        if (page.name === "") {
                            page.name = result[i].name || result[i].identity || ""
                        }
                        page.loadContact()
                        return
                    }
                }
            })
        } else {
            loadContact()
        }
    }

    function loadContact() {
        if (conversation.type !== "contact" || attachedContact !== null) {
            return
        }
        rpc.call("contacts.list", {}, function (error, result) {
            if (error) {
                return
            }
            for (var i = 0; i < result.length; i++) {
                if (result[i].identity === page.conversation.identity) {
                    page.attachedContact = result[i]
                    return
                }
            }
        })
    }

    // Day separators: ListView sections keyed by local midnight.
    function dayOf(iso) {
        var d = new Date(iso)
        d.setHours(0, 0, 0, 0)
        return d.toISOString()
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

    ListModel { id: messages }

    // The message being quoted in the next text, if any (Desktop: "Quote").
    property string quoteId
    property string quoteSender
    property string quoteText

    readonly property string ownIdentity: rpc.state.identity || ""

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

    // Reactions grouped by emoji, in order of first use (Whisperfish: grouped_reactions.rs).
    function groupReactions(reactions) {
        var groups = []
        var byEmoji = {}
        for (var i = 0; i < reactions.length; i++) {
            var reaction = reactions[i]
            var group = byEmoji[reaction.emoji]
            if (!group) {
                group = {emoji: reaction.emoji, count: 0, own: false}
                byEmoji[reaction.emoji] = group
                groups.push(group)
            }
            group.count++
            if (reaction.senderIdentity === ownIdentity) {
                group.own = true
            }
        }
        return groups
    }

    function ownReactions(reactionsJson) {
        var own = []
        var groups = JSON.parse(reactionsJson)
        for (var i = 0; i < groups.length; i++) {
            if (groups[i].own) {
                own.push(groups[i].emoji)
            }
        }
        return own
    }

    // Tapping an emoji you already reacted with withdraws it, like Desktop. The bridge refuses what the receiver
    // can't take (e.g. withdrawing from an old app) and says why.
    function react(messageId, emoji, reactionsJson) {
        var withdraw = ownReactions(reactionsJson).indexOf(emoji) >= 0
        rpc.call("messages.react", {conversationId: conversationId, messageId: messageId, emoji: emoji,
                                    withdraw: withdraw}, function (error) {
            if (error) {
                Notices.show(error.message, Notice.Short)
            }
        })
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
        rpc.call("messages.delete", {conversationId: conversationId, messageId: messageId, forEveryone: forEveryone},
                 function (error) {
            if (error) {
                Notices.show(error.message, Notice.Short)
            }
        })
    }

    function remove(messageId) {
        for (var i = messages.count - 1; i >= 0; i--) {
            if (messages.get(i).id === messageId) {
                messages.remove(i)
                return
            }
        }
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

    function jumpTo(messageId) {
        for (var i = messages.count - 1; i >= 0; i--) {
            if (messages.get(i).id === messageId) {
                list.positionViewAtIndex(i, ListView.Center)
                return
            }
        }
    }

    readonly property var shownTypes: ["text", "image", "video", "audio", "file", "deleted"]

    function statusMark(status) {
        switch (status) {
        case "pending": return " ◷"
        case "sent": return " ✓"
        case "delivered": return " ✓✓"
        case "read": return " <font color=\"" + Theme.highlightColor + "\">✓✓</font>"
        default: return ""
        }
    }

    // The loaded image messages, oldest first, for the gallery (ViewImagePage); `index` is `messageId`'s.
    function images(messageId) {
        var list = []
        var index = 0
        for (var i = 0; i < messages.count; i++) {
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

    function update(message) {
        var file = message.file || {}
        var location = message.location
        var quote = message.quote
        var can = message.can || {}
        var outbound = message.direction === "outbound"
        var item = {
            id: message.id,
            type: message.type,
            outbound: outbound,
            senderName: outbound ? qsTr("You") : message.senderName || message.senderIdentity || "",
            senderColor: message.senderColor || "",
            day: dayOf(message.createdAt),
            // Text messages: the text; media: the caption; locations: shown as a card instead.
            text: location ? "" : message.text || (shownTypes.indexOf(message.type) >= 0 ? "" : "[" + message.type + "]"),
            createdAt: message.createdAt,
            // Desktop's formatting (markup, mention names, links) as StyledText, if any (RPC `Message.html`).
            html: location ? "" : message.html || "",
            bigEmoji: !!message.bigEmoji,
            status: message.status || "",
            // ListModel roles must exist with the same type in every item, so files and locations are flattened.
            mediaType: file.mediaType || "",
            fileName: file.name || "",
            fileState: file.state || "",
            fileSize: file.size || 0,
            duration: file.duration || 0,
            animated: !!file.animated || file.mediaType === "image/gif",
            sticker: !!file.sticker,
            hasThumbnail: !!file.hasThumbnail,
            hasLocation: !!location,
            lat: location ? location.lat : 0,
            lon: location ? location.lon : 0,
            locationLabel: location && location.label ? location.label : "",
            reactionsJson: JSON.stringify(groupReactions(message.reactions || [])),
            canReact: can.react || "none",
            canQuote: !!can.quote,
            canForward: !!can.forward,
            canEdit: !!can.edit,
            canDeleteForEveryone: !!can.deleteForEveryone,
            canDeleteForMe: !!can.deleteForMe,
            edited: !!message.editedAt,
            hasQuote: !!quote,
            quoteId: quote && quote !== "not-found" ? quote.id : "",
            quoteSender: !quote || quote === "not-found" ? ""
                         : quote.senderIdentity === ownIdentity ? qsTr("You")
                         : quote.senderName || quote.senderIdentity,
            quoteText: !quote ? "" : quote === "not-found" ? qsTr("This message could not be found")
                                                           : previewText(quote.type, quote.text)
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
        loadConversation()
    }

    Component.onCompleted: open()
    Component.onDestruction: {
        saveDraft()
        rpc.call("conversations.close", {conversationId: conversationId})
    }

    Connections {
        target: rpc
        onNotification: {
            if (method === "conversations.events" && params.conversation.id === page.conversationId) {
                page.conversation = params.conversation
                page.name = params.conversation.name || params.conversation.identity || page.name
            } else if (method === "messages.removed" && params.conversationId === page.conversationId) {
                page.remove(params.messageId)
                if (params.messageId === page.editId) {
                    page.clearEdit()
                }
            } else if (method === "messages.events" && params.message.conversationId === page.conversationId) {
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

    // Fixed above the messages, so it doesn't scroll away (Whisperfish: ConversationPage.qml, pageHeader).
    PageHeader {
        id: header
        anchors.top: parent.top
        title: page.name
        description: page.subtitle()
        // Leave room for the avatar on the left (Whisperfish: ConversationPageHeader.qml).
        leftMargin: headerAvatar.width + 2 * Theme.horizontalPageMargin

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


        section {
            property: "day"
            delegate: Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: list.width - 2 * Theme.horizontalPageMargin
                height: implicitHeight + Theme.paddingLarge
                verticalAlignment: Text.AlignBottom
                horizontalAlignment: Text.AlignHCenter
                font.pixelSize: Theme.fontSizeExtraSmall
                color: Theme.highlightColor
                text: Format.formatDate(new Date(section), Formatter.TimepointSectionRelative)
            }
        }

        delegate: ListItem {
            id: item

            readonly property bool isVisual: model.type === "image" || model.type === "video"
            // A name for saving: the sender's, or one from the media type.
            readonly property string saveName: model.fileName !== "" ? model.fileName
                                              : model.id + "." + (model.mediaType.split("/")[1] || "bin")

            // For the reaction buttons, which sit in a Repeater with its own `model`.
            readonly property string msgId: model.id
            readonly property string reactions: model.reactionsJson
            readonly property string reactMode: model.canReact
            readonly property var reactionGroups: JSON.parse(model.reactionsJson)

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
                                   messageId: model.id, fileName: item.saveName})
                } else if (model.type === "file") {
                    media.save(page.conversationId, model.id, item.saveName, true)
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
                                highlighted: down || page.ownReactions(item.reactions).indexOf(modelData) >= 0
                                onClicked: {
                                    page.react(item.msgId, modelData, item.reactions)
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
                            visible: item.reactMode === "emoji"
                            height: parent.height
                            icon.source: "image://theme/icon-m-add"
                            onClicked: {
                                contextMenu.close()
                                pageStack.push(Qt.resolvedUrl("ReactionPage.qml"), {
                                    conversationId: page.conversationId, messageId: item.msgId,
                                    ownReactions: page.ownReactions(item.reactions)})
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
                        visible: item.canSave
                        text: qsTr("Save to Downloads")
                        onClicked: media.save(page.conversationId, model.id, item.saveName, false)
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
                            var id = item.msgId
                            item.remorseAction(qsTr("Deleting for everyone"), function () { page.deleteMessage(id, true) })
                        }
                    }
                    MenuItem {
                        visible: model.canDeleteForMe
                        text: qsTr("Delete from this device")
                        onClicked: {
                            var id = item.msgId
                            item.remorseAction(qsTr("Deleting"), function () { page.deleteMessage(id, false) })
                        }
                    }
                }
            }

            BubbleBackground {
                visible: !item.bare
                x: bubble.x - item.pad
                y: bubble.y - item.pad
                width: bubble.width + 2 * item.pad
                height: bubble.height + 2 * item.pad
                outbound: model.outbound
                highlighted: item.highlighted
            }

            Column {
                id: bubble
                x: model.outbound ? parent.width - width - Theme.horizontalPageMargin - item.pad
                                  : Theme.horizontalPageMargin + item.pad
                y: item.pad
                // The item's own width: the Loader's follows it a moment later, which Qt 5.6 reported as a binding loop.
                width: attachment.item ? attachment.item.width
                                       : Math.min(Math.max(bodyWidth.implicitWidth, quote.implicitWidth, reactionRow.chipsWidth,
                                                           senderLabel.visible ? senderLabel.implicitWidth : 0),
                                                  page.width * 0.75 - 2 * item.pad)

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
                    sourceComponent: item.isVisual ? thumbnail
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
                    visible: item.reactionGroups.length > 0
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
                        model: item.reactionGroups
                        BackgroundItem {
                            width: chipLabel.implicitWidth + 2 * Theme.paddingSmall
                            height: chipLabel.implicitHeight + Theme.paddingSmall
                            enabled: item.reactMode !== "none"
                            highlighted: down || modelData.own
                            onClicked: page.react(item.msgId, modelData.emoji, item.reactions)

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

                // Time, edited, and Desktop's status as ticks: pending ◷, sent ✓, delivered ✓✓, read ✓✓ highlighted.
                Label {
                    width: parent.width
                    horizontalAlignment: model.outbound ? Text.AlignRight : Text.AlignLeft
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
                          + page.statusMark(model.status)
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
                        highlighted: item.highlighted
                        source: Theme.iconForMimeType(model.mediaType)
                    }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width - Theme.iconSizeMedium - parent.spacing

                        Label {
                            textFormat: Text.PlainText
                            width: parent.width
                            truncationMode: TruncationMode.Fade
                            text: item.saveName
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
                        highlighted: item.highlighted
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

        VerticalScrollDecorator {}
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
        rpc.call("messages.sendFiles", {conversationId: conversationId, files: prepared}, function (error) {
            page.sending = false
            if (error) {
                Notices.show(error.message, Notice.Long)
            }
        })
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
            rpc.call("messages.edit", {conversationId: conversationId, messageId: edit.id, text: edit.text},
                     function (error) {
                if (error) {
                    page.startEdit(edit.id, edit.type, edit.original)
                    input.text = edit.text
                    Notices.show(error.message, Notice.Short)
                }
            })
            return
        }
        var message = input.text
        var params = {conversationId: conversationId, text: message}
        var quote = {id: quoteId, sender: quoteSender, text: quoteText}
        if (quote.id !== "") {
            params.quotedMessageId = quote.id
        }
        input.text = ""
        clearQuote()
        rpc.call("messages.sendText", params, function (error) {
            if (error) {
                input.text = message
                if (quote.id !== "") {
                    page.startQuote(quote.id, quote.sender, quote.text)
                }
                Notices.show(error.message, Notice.Short)
            }
        })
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
        height: input.height

        IconButton {
            id: attachButton
            anchors {
                left: parent.left
                leftMargin: Theme.horizontalPageMargin - Theme.paddingMedium
                bottom: parent.bottom
                bottomMargin: Theme.paddingMedium
            }
            enabled: page.editId === "" && !page.sending
            icon.source: "image://theme/icon-m-attach"
            icon.opacity: page.sending ? 0 : 1
            onClicked: pageStack.push(pickerDialog)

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
            height: Math.min(Math.max(implicitHeight, Theme.itemSizeMedium), maxHeight)
            font.pixelSize: Theme.fontSizeSmall
            placeholderText: qsTr("Message")
            labelVisible: false
            textRightMargin: 0
            focusOutBehavior: FocusBehavior.KeepFocus
            Component.onCompleted: text = draft.value
            onTextChanged: draftTimer.restart()
        }

        IconButton {
            id: sendButton
            anchors {
                right: parent.right
                rightMargin: Theme.horizontalPageMargin - Theme.paddingMedium
                bottom: parent.bottom
                bottomMargin: Theme.paddingMedium
            }
            enabled: page.canSend
            icon.source: page.editId !== "" ? "image://theme/icon-m-accept" : "image://theme/icon-m-send"
            onClicked: page.send()
        }
    }
}
