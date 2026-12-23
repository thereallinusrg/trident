// SPDX-License-Identifier: AGPL-3.0-only
// The conversations (ConversationModel, filled from conversations.list and conversations.events), with each chat's
// picture.
// Like Desktop: pinned chats first, then newest first; archived chats apart (here a second view of the same page, like
// Whisperfish's); a draft shows instead of the last message, and a private chat's message never shows.
// Like Whisperfish: date sections, search from the pull-down menu, long press to pin or archive.
import QtQuick 2.6
import Sailfish.Silica 1.0
import Nemo.Configuration 1.0
import harbour.trident 1.0
import "../components"

Page {
    id: page
    objectName: "chats"   // ContactsPage, ContactPage and the dialogs open chats above this page

    // The shared ConversationModel (context property `conversations`), filtered for this view.
    ConversationFilter {
        id: shown
        source: conversations
        archived: page.showArchived
        query: page.query
    }

    property bool showArchived
    property bool searching
    property string query

    function preview(message) {
        if (!message || !message.type) {
            return ""
        }
        var kinds = {image: qsTr("Image"), video: qsTr("Video"), audio: qsTr("Audio"), file: qsTr("File")}
        var text = message.location ? qsTr("Location") + (message.location.label ? ": " + message.location.label : "")
                 : message.type === "text" ? (message.plainText || message.text)
                 : message.type === "deleted" ? qsTr("Message deleted")
                 : kinds[message.type] ? kinds[message.type] + (message.text ? ": " + (message.plainText || message.text) : "")
                 : message.type === "poll" ? qsTr("Poll")
                 : qsTr("Message")
        return message.direction === "outbound" ? qsTr("You: %1").arg(text) : text
    }

    SilicaListView {
        id: list
        // Otherwise the list gives focus to its current item whenever the search changes the rows, which takes it
        // from the SearchField in the header and closes the keyboard after every letter (#100).
        currentIndex: -1
        anchors.fill: parent
        model: shown

        PullDownMenu {
            MenuItem {
                text: qsTr("Settings")
                visible: !page.showArchived
                onClicked: pageStack.push(Qt.resolvedUrl("SettingsPage.qml"))
            }
            MenuItem {
                text: page.showArchived ? qsTr("Back to chats") : qsTr("Archived chats (%1)").arg(conversations.archivedCount)
                visible: page.showArchived || conversations.archivedCount > 0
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
                description: rpc.state.connection === "disconnected" ? qsTr("Offline")
                           : rpc.state.connection && rpc.state.connection !== "connected" ? qsTr("Connecting")
                           : ""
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
                                           : appLanguage.day(new Date(section))
            }
        }

        ViewPlaceholder {
            enabled: shown.count === 0
            text: page.query !== "" ? qsTr("No chats found")
                : page.showArchived ? qsTr("No archived chats") : qsTr("No chats yet")
        }

        delegate: ListItem {
            id: delegate
            contentHeight: Theme.itemSizeMedium
            onClicked: pageStack.push(Qt.resolvedUrl("ConversationPage.qml"), {conversationId: model.id, name: model.name})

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
                    onClicked: conversations.setVisibility(model.id, model.pinned ? "show" : "pinned")
                }
                MenuItem {
                    text: model.archived ? qsTr("Restore to chats") : qsTr("Archive")
                    onClicked: conversations.setVisibility(model.id, model.archived ? "show" : "archived")
                }
                // Desktop's "Empty chat" and "Delete chat": this device only. A deleted chat comes back with the
                // next message; its draft goes with it.
                MenuItem {
                    text: qsTr("Empty chat")
                    onClicked: {
                        var id = model.id
                        delegate.remorseAction(qsTr("Emptying chat"), function () { conversations.empty(id) })
                    }
                }
                MenuItem {
                    text: qsTr("Delete chat")
                    onClicked: {
                        var id = model.id
                        delegate.remorseAction(qsTr("Deleting chat"), function () {
                            draft.value = ""
                            conversations.deleteConversation(id)
                        })
                    }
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
                          : page.escapeHtml(model.isPrivate ? qsTr("Private") : page.preview(model.lastMessage))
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
