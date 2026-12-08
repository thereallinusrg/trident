// SPDX-License-Identifier: AGPL-3.0-only
// contacts.add: ID and optional names, like Desktop's ContactAddForm in one step. Accepting looks the ID up first
// (acceptBlocked, canAccept stays false); on success the dialog opens the chat above `chats`. No acceptDestination:
// Silica creates that page before the lookup could set its properties. The opener passes `chats`, since
// pageStack.find misbehaves inside a Dialog since SFOS 4.0.1 (harbour-fernschreiber ChatSelectionPage.qml).
import QtQuick 2.6
import Sailfish.Silica 1.0

Dialog {
    id: dialog

    property bool busy
    property string error
    property Item chats

    readonly property bool idValid: /^[A-Z0-9*][A-Z0-9]{7}$/.test(idField.text)

    canAccept: false

    onAcceptBlocked: add()

    function add() {
        if (!idValid || busy) {
            return
        }
        busy = true
        error = ""
        rpc.call("contacts.add", {identity: idField.text, firstName: firstName.text, lastName: lastName.text},
                 function (rpcError, result) {
            busy = false
            if (rpcError) {
                error = qsTr("Could not reach the directory. Check the connection.")
                console.warn("contacts.add failed:", rpcError.message)
            } else if (result.status === "own-id") {
                error = qsTr("This is your own ID.")
            } else if (result.status === "invalid") {
                error = qsTr("This ID doesn't exist or was revoked.")
            } else {
                pageStack.replaceAbove(chats, Qt.resolvedUrl("ConversationPage.qml"),
                                       {conversationId: result.contact.conversationId,
                                        name: result.contact.name || result.contact.identity})
            }
        })
    }

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height

        Column {
            id: column
            width: parent.width

            DialogHeader {
                acceptText: qsTr("Add")
                title: qsTr("Add contact")
            }

            TextField {
                id: idField
                width: parent.width
                enabled: !dialog.busy
                focus: true
                label: qsTr("ID")
                placeholderText: qsTr("ID (8 characters)")
                inputMethodHints: Qt.ImhUppercaseOnly | Qt.ImhNoPredictiveText | Qt.ImhNoAutoUppercase
                validator: RegExpValidator { regExp: /[A-Za-z0-9*]{0,8}/ }
                onTextChanged: {
                    if (text !== text.toUpperCase()) {
                        text = text.toUpperCase()
                    }
                    dialog.error = ""
                }
                EnterKey.enabled: dialog.idValid
                EnterKey.iconSource: "image://theme/icon-m-enter-next"
                EnterKey.onClicked: firstName.focus = true
            }
            TextField {
                id: firstName
                width: parent.width
                enabled: !dialog.busy
                label: qsTr("First name (optional)")
                placeholderText: label
                EnterKey.iconSource: "image://theme/icon-m-enter-next"
                EnterKey.onClicked: lastName.focus = true
            }
            TextField {
                id: lastName
                width: parent.width
                enabled: !dialog.busy
                label: qsTr("Last name (optional)")
                placeholderText: label
                EnterKey.enabled: dialog.idValid
                EnterKey.iconSource: "image://theme/icon-m-enter-accept"
                EnterKey.onClicked: dialog.add()
            }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                size: BusyIndicatorSize.Medium
                running: dialog.busy
                visible: running
            }
            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                visible: text !== ""
                wrapMode: Text.Wrap
                color: Theme.errorColor
                text: dialog.error
            }
        }

        VerticalScrollDecorator {}
    }
}
