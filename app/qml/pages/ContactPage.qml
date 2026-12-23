// SPDX-License-Identifier: AGPL-3.0-only
// Read-only contact details (a Contact from contacts.list). Read-only text fields as in Whisperfish's
// qml/pages/RecipientProfilePage.qml.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page

    property var contact
    // The ConversationPage this page is attached to, if any: no "Open chat", but its pin and archive.
    property var chat: null

    readonly property var verificationTexts: ({
        "unverified": qsTr("Not verified"),
        "server-verified": qsTr("Verified by the server"),
        "fully-verified": qsTr("Verified in person")
    })
    readonly property var activityTexts: ({
        "active": qsTr("Active"),
        "inactive": qsTr("Inactive"),
        "invalid": qsTr("Invalid ID: messages can't be sent")
    })

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height

        PullDownMenu {
            // Emptying and deleting the chat, as in the chat list's context menu.
            MenuItem {
                visible: page.chat !== null
                text: qsTr("Delete chat")
                onClicked: remorse.execute(qsTr("Deleting chat"), function () { page.chat.deleteChat() })
            }
            MenuItem {
                visible: page.chat !== null
                text: qsTr("Empty chat")
                onClicked: remorse.execute(qsTr("Emptying chat"), function () { page.chat.emptyChat() })
            }
            // The chat's visibility, as in the chat list's context menu.
            MenuItem {
                visible: page.chat !== null && page.chat.visibility !== "archived"
                text: page.chat !== null && page.chat.visibility === "pinned" ? qsTr("Unpin") : qsTr("Pin to top")
                onClicked: page.chat.setVisibility(page.chat.visibility === "pinned" ? "show" : "pinned")
            }
            MenuItem {
                visible: page.chat !== null
                text: page.chat !== null && page.chat.visibility === "archived" ? qsTr("Restore to chats") : qsTr("Archive")
                onClicked: page.chat.setVisibility(page.chat.visibility === "archived" ? "show" : "archived")
            }
            MenuItem {
                visible: page.chat === null
                text: qsTr("Open chat")
                // Directly above the chat list, like ContactsPage.
                onClicked: pageStack.replaceAbove(pageStack.find(function (p) { return p.objectName === "chats" }),
                                                  Qt.resolvedUrl("ConversationPage.qml"),
                                                  {conversationId: contact.conversationId,
                                                   name: contact.name || contact.identity})
            }
        }

        Column {
            id: column
            width: parent.width

            PageHeader { title: contact.name || contact.identity }

            TextField {
                width: parent.width
                readOnly: true
                label: qsTr("ID")
                text: contact.identity
            }
            TextField {
                width: parent.width
                readOnly: true
                visible: text.length > 0
                label: qsTr("Nickname")
                text: contact.nickname ? "~" + contact.nickname : ""
            }
            TextField {
                width: parent.width
                readOnly: true
                label: qsTr("Verification")
                text: verificationTexts[contact.verification] || contact.verification
            }
            TextField {
                width: parent.width
                readOnly: true
                label: qsTr("Status")
                text: activityTexts[contact.activity] || contact.activity
                color: contact.activity === "invalid" ? Theme.errorColor : Theme.primaryColor
            }
        }

        VerticalScrollDecorator {}
    }

    RemorsePopup { id: remorse }
}
