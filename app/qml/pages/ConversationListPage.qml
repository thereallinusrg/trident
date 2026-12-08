// SPDX-License-Identifier: AGPL-3.0-only
// conversations.list, kept up to date by conversations.events, with each chat's picture.
// Like Desktop: pinned chats first, then newest first; archived chats apart (here a second view of the same page, like
// Whisperfish's); a draft shows instead of the last message, and a private chat's message never shows.
// Like Whisperfish: date sections, search from the pull-down menu, long press to pin or archive.
import QtQuick 2.6
import Sailfish.Silica 1.0
import Nemo.Configuration 1.0
import "../components"

Page {
    id: page
    objectName: "chats"   // ContactsPage, ContactPage and the dialogs open chats above this page

    ListModel { id: conversations }

    // Every Conversation by id, listed or not; the model shows those `include` accepts.
    property var all: ({})
    property bool showArchived
    property bool searching
    property string query

    onShowArchivedChanged: rebuild()
    onQueryChanged: rebuild()

    function preview(message) {
        if (!message) {
            return ""
        }
        var kinds = {image: qsTr("Image"), video: qsTr("Video"), audio: qsTr("Audio"), file: qsTr("File")}
        var text = message.location ? qsTr("Location") + (message.location.label ? ": " + message.location.label : "")
                 : message.type === "text" ? (message.plainText || message.text)
                 : message.type === "deleted" ? qsTr("Message deleted")
                 : kinds[message.type] ? kinds[message.type] + (message.text ? ": " + (message.plainText || message.text) : "")
                 : "[" + message.type + "]"
        return message.direction === "outbound" ? qsTr("You: %1").arg(text) : text
    }

    function archivedCount() {
        var n = 0
        for (var id in all) {
            if (all[id].visibility === "archived" && all[id].lastUpdate) {
                n++
            }
        }
        return n
    }

    // Like Desktop (conversation-nav/transformers.ts): a conversation that never had a message isn't listed.
    function include(conversation) {
        if (!conversation.lastUpdate || (conversation.visibility === "archived") !== showArchived) {
            return false
        }
        var q = query.trim().toLowerCase()
        return q === "" || (conversation.name || "").toLowerCase().indexOf(q) !== -1
                || (conversation.identity || "").toLowerCase().indexOf(q) !== -1
    }

    // Desktop's conversationCompareFn: pinned first, then by last update. ISO timestamps sort as strings.
    function sortKey(conversation) {
        return (conversation.visibility === "pinned" ? "1" : "0") + conversation.lastUpdate
    }

    function day(iso) {
        var d = new Date(iso)
        d.setHours(0, 0, 0, 0)
        return d.toISOString()
    }

    function item(conversation) {
        return {
            id: conversation.id,
            name: conversation.name || conversation.identity || "",
            type: conversation.type,
            unreadCount: conversation.unreadCount,
            avatarColor: conversation.avatar ? conversation.avatar.color : "",
            avatarInitials: conversation.avatar ? conversation.avatar.initials : "",
            avatarPath: conversation.avatar && conversation.avatar.path ? conversation.avatar.path : "",
            lastUpdate: conversation.lastUpdate || "",
            pinned: conversation.visibility === "pinned",
            archived: conversation.visibility === "archived",
            isPrivate: !!conversation.private,
            sortKey: sortKey(conversation),
            // Whisperfish's sections: Pinned, then by day.
            section: conversation.visibility === "pinned" ? "pinned" : day(conversation.lastUpdate),
            // For the chat's header, without fetching the list again.
            json: JSON.stringify(conversation),
            preview: conversation.private ? qsTr("Private") : preview(conversation.lastMessage)
        }
    }

    function update(conversation) {
        var next = all
        next[conversation.id] = conversation
        all = next
        for (var i = 0; i < conversations.count; i++) {
            if (conversations.get(i).id === conversation.id) {
                conversations.remove(i)
                break
            }
        }
        if (!include(conversation)) {
            return
        }
        var entry = item(conversation)
        var at = 0
        while (at < conversations.count && conversations.get(at).sortKey > entry.sortKey) {
            at++
        }
        conversations.insert(at, entry)
    }

    function rebuild() {
        var list = []
        for (var id in all) {
            if (include(all[id])) {
                list.push(item(all[id]))
            }
        }
        list.sort(function (a, b) { return a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0 })
        conversations.clear()
        for (var i = 0; i < list.length; i++) {
            conversations.append(list[i])
        }
    }

    function reload() {
        rpc.call("conversations.list", {}, function (error, result) {
            if (error) {
                console.warn("conversations.list failed:", error.message)
                return
            }
            var next = {}
            for (var i = 0; i < result.length; i++) {
                next[result[i].id] = result[i]
            }
            page.all = next
            page.rebuild()
        })
    }

    function setVisibility(conversationId, visibility) {
        rpc.call("conversations.setVisibility", {conversationId: conversationId, visibility: visibility},
                 function (error) {
            if (error) {
                Notices.show(error.message, Notice.Short)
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
        id: list
        anchors.fill: parent
        model: conversations

        PullDownMenu {
            MenuItem {
                text: qsTr("Settings")
                visible: !page.showArchived
                onClicked: pageStack.push(Qt.resolvedUrl("SettingsPage.qml"))
            }
            MenuItem {
                text: page.showArchived ? qsTr("Back to chats") : qsTr("Archived chats (%1)").arg(page.archivedCount())
                visible: page.showArchived || page.archivedCount() > 0
                onClicked: page.showArchived = !page.showArchived
            }
            MenuItem {
                text: page.searching ? qsTr("Stop searching") : qsTr("Search")
                onClicked: {
                    page.searching = !page.searching
                    if (!page.searching) {
                        page.query = ""
                    }
                }
            }
            MenuItem {
                text: qsTr("New group")
                visible: !page.showArchived
                onClicked: pageStack.push(Qt.resolvedUrl("GroupDialog.qml"), {chats: page})
            }
            MenuItem {
                text: qsTr("New chat")
                visible: !page.showArchived
                onClicked: pageStack.push(Qt.resolvedUrl("ContactsPage.qml"))
            }
        }

        header: Column {
            width: list.width

            PageHeader {
                title: page.showArchived ? qsTr("Archived chats") : qsTr("Chats")
                description: rpc.state.connection && rpc.state.connection !== "connected" ? rpc.state.connection : ""
            }
            SearchField {
                id: search
                width: parent.width
                visible: page.searching
                placeholderText: qsTr("Search chats")
                onTextChanged: page.query = text
                onVisibleChanged: {
                    if (visible) {
                        forceActiveFocus()
                    } else {
                        text = ""
                    }
                }
                EnterKey.iconSource: "image://theme/icon-m-enter-close"
                EnterKey.onClicked: focus = false
            }
        }

        section {
            property: "section"
            delegate: SectionHeader {
                text: section === "pinned" ? qsTr("Pinned")
                                           : Format.formatDate(new Date(section), Formatter.TimepointSectionRelative)
            }
        }

        ViewPlaceholder {
            enabled: conversations.count === 0
            text: page.query !== "" ? qsTr("No chats found")
                : page.showArchived ? qsTr("No archived chats") : qsTr("No chats yet")
        }

        delegate: ListItem {
            id: delegate
            contentHeight: Theme.itemSizeMedium
            onClicked: pageStack.push(Qt.resolvedUrl("ConversationPage.qml"), {
                conversationId: model.id, name: model.name, conversation: JSON.parse(model.json)})

            // ConversationPage keeps the unsent text here.
            ConfigurationValue {
                id: draft
                key: "/apps/harbour-trident/drafts/" + model.id
                defaultValue: ""
            }

            menu: ContextMenu {
                MenuItem {
                    visible: !model.archived
                    text: model.pinned ? qsTr("Unpin") : qsTr("Pin to top")
                    onClicked: page.setVisibility(model.id, model.pinned ? "show" : "pinned")
                }
                MenuItem {
                    text: model.archived ? qsTr("Restore to chats") : qsTr("Archive")
                    onClicked: page.setVisibility(model.id, model.archived ? "show" : "archived")
                }
            }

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
                    right: side.left
                    leftMargin: Theme.paddingLarge
                    rightMargin: Theme.paddingMedium
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    color: delegate.highlighted || model.unreadCount > 0 ? Theme.highlightColor : Theme.primaryColor
                    text: model.name
                }
                // Desktop: the draft comes first (conversation-preview-list/helpers.ts).
                Label {
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    font.italic: model.isPrivate && draft.value === ""
                    color: delegate.highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    textFormat: Text.StyledText
                    text: draft.value !== ""
                          ? "<font color=\"" + Theme.highlightColor + "\">" + qsTr("Draft:") + "</font> "
                            + page.escapeHtml(draft.value)
                          : page.escapeHtml(model.preview)
                }
            }

            Column {
                id: side
                anchors {
                    right: parent.right
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    textFormat: Text.PlainText
                    anchors.right: parent.right
                    font.pixelSize: Theme.fontSizeExtraSmall
                    color: delegate.highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    // The section header gives the day; pinned chats have none (Whisperfish: SessionDelegate.qml).
                    text: model.lastUpdate !== ""
                          ? Format.formatDate(new Date(model.lastUpdate),
                                              model.section === "pinned" ? Formatter.Timepoint : Formatter.TimeValue)
                          : ""
                }
                Label {
                    textFormat: Text.PlainText
                    anchors.right: parent.right
                    visible: model.unreadCount > 0
                    color: Theme.highlightColor
                    font.bold: true
                    text: model.unreadCount
                }
            }
        }

        VerticalScrollDecorator {}
    }

    // For StyledText (the preview may contain anything).
    function escapeHtml(text) {
        return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, " ")
    }
}
