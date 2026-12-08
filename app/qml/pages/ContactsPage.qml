// SPDX-License-Identifier: AGPL-3.0-only
// contacts.list with a search field. Tap opens the chat (every contact has a conversation); the menu shows details.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page

    property var all: []
    property string query

    ListModel { id: contacts }

    function activityText(contact) {
        return contact.activity === "invalid" ? qsTr("Invalid ID")
             : contact.activity === "inactive" ? qsTr("Inactive")
             : ""
    }

    function filter() {
        var query = page.query.toLowerCase()
        contacts.clear()
        for (var i = 0; i < all.length; i++) {
            var contact = all[i]
            if (query === "" || contact.name.toLowerCase().indexOf(query) !== -1
                    || contact.identity.toLowerCase().indexOf(query) !== -1) {
                contacts.append({
                    identity: contact.identity,
                    name: contact.name || contact.identity,
                    conversationId: contact.conversationId,
                    description: activityText(contact) || contact.identity,
                    at: i   // index into `all`: a ListModel turns nested objects into models
                })
            }
        }
    }

    function reload() {
        rpc.call("contacts.list", {}, function (error, result) {
            if (error) {
                console.warn("contacts.list failed:", error.message)
                return
            }
            all = result
            filter()
        })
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
                onTextChanged: {
                    page.query = text
                    page.filter()
                }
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
            enabled: contacts.count === 0 && page.all.length === 0
            text: qsTr("No contacts")
            hintText: qsTr("Pull down to add one")
        }

        delegate: ListItem {
            contentHeight: Theme.itemSizeMedium
            // Directly above the chat list, so Back from the chat goes there.
            onClicked: pageStack.replaceAbove(page.chats(), Qt.resolvedUrl("ConversationPage.qml"),
                                              {conversationId: model.conversationId, name: model.name})

            menu: ContextMenu {
                MenuItem {
                    text: qsTr("Details")
                    onClicked: pageStack.push(Qt.resolvedUrl("ContactPage.qml"), {contact: page.all[model.at]})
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
                    text: model.name
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    color: highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    text: model.description
                }
            }
        }

        VerticalScrollDecorator {}
    }
}
