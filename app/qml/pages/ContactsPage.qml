// SPDX-License-Identifier: AGPL-3.0-only
// contacts.list with a search field. Tap opens the chat (every contact has a conversation); the menu shows details.
import QtQuick 2.6
import Sailfish.Silica 1.0
import harbour.trident 1.0

Page {
    id: page

    RpcListModel {
        id: contacts
        client: rpc
        method: "contacts.list"
    }

    function activityText(contact) {
        return contact.activity === "invalid" ? qsTr("Invalid ID")
             : contact.activity === "inactive" ? qsTr("Inactive")
             : ""
    }

    function reload() {
        contacts.reload()
    }

    function chats() {
        return pageStack.find(function (p) { return p.objectName === "chats" })
    }

    Component.onCompleted: reload()

    SilicaListView {
        id: list
        // Otherwise the list gives focus to its current item whenever the search changes the rows, which takes it
        // from the SearchField in the header and closes the keyboard after every letter (#100).
        currentIndex: -1
        anchors.fill: parent
        model: contacts

        header: Column {
            width: list.width
            PageHeader { title: qsTr("New chat") }
            SearchField {
                width: parent.width
                placeholderText: qsTr("Search contacts")
                inputMethodHints: Qt.ImhNoPredictiveText
                onTextChanged: contacts.query = text
                EnterKey.iconSource: "image://theme/icon-m-enter-close"
                EnterKey.onClicked: focus = false
            }
        }

        PullDownMenu {
            MenuItem {
                text: qsTr("Add contact")
                onClicked: pageStack.push(Qt.resolvedUrl("AddContactDialog.qml"),
                                          {chats: page.chats()})
            }
        }

        ViewPlaceholder {
            enabled: contacts.count === 0 && !contacts.loading
            text: contacts.error || (contacts.query !== "" ? qsTr("No contacts found") : qsTr("No contacts"))
            hintText: contacts.error || contacts.query !== "" ? "" : qsTr("Pull down to add one")
        }

        delegate: ListItem {
            readonly property var contact: model.item
            readonly property string name: contact.name || contact.identity
            contentHeight: Theme.itemSizeMedium
            // Directly above the chat list, so Back from the chat goes there.
            onClicked: pageStack.replaceAbove(page.chats(), Qt.resolvedUrl("ConversationPage.qml"),
                                              {conversationId: contact.conversationId, name: name})

            menu: ContextMenu {
                MenuItem {
                    text: qsTr("Details")
                    onClicked: pageStack.push(Qt.resolvedUrl("ContactPage.qml"), {contact: contact})
                }
            }

            Column {
                anchors {
                    left: parent.left
                    right: parent.right
                    leftMargin: Theme.horizontalPageMargin
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    color: highlighted ? Theme.highlightColor : Theme.primaryColor
                    text: name
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    color: highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    text: page.activityText(contact) || contact.identity
                }
            }
        }

        VerticalScrollDecorator {}
    }
}
