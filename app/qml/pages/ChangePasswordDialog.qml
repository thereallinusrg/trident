// SPDX-License-Identifier: AGPL-3.0-only
// Changes the password that encrypts this device's key storage (PLAN §4 task 33), like Desktop's ChangePassword.svelte:
// the current one, a new one of at least `minPasswordLength` characters that differs from it, twice. The window sends
// it (window.changePassword) and replaces a saved copy.
import QtQuick 2.6
import Sailfish.Silica 1.0

Dialog {
    id: dialog

    // Settings.minPasswordLength
    property int minPasswordLength: 8

    readonly property bool tooShort: newPassword.text.length < minPasswordLength
    readonly property bool same: newPassword.text !== "" && newPassword.text === currentPassword.text
    readonly property bool mismatch: repeat.text !== newPassword.text

    canAccept: currentPassword.text !== "" && !tooShort && !same && !mismatch
    onAccepted: window.changePassword(currentPassword.text, newPassword.text)

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height

        Column {
            id: column
            width: parent.width

            DialogHeader {
                acceptText: qsTr("Change")
                title: qsTr("Change password")
            }

            Label {
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.highlightColor
                text: qsTr("The password protects Trident's data on this phone. Keep it safe: it can't be reset. "
                           + "If you forget it, remove this device and link it again.")
            }

            Item { width: 1; height: Theme.paddingLarge }

            PasswordField {
                id: currentPassword
                width: parent.width
                label: qsTr("Current password")
                EnterKey.iconSource: "image://theme/icon-m-enter-next"
                EnterKey.onClicked: newPassword.focus = true
            }

            PasswordField {
                id: newPassword
                width: parent.width
                label: dialog.tooShort ? qsTr("At least %n characters", "", dialog.minPasswordLength)
                     : dialog.same ? qsTr("Must differ from the current password")
                     : qsTr("New password")
                EnterKey.iconSource: "image://theme/icon-m-enter-next"
                EnterKey.onClicked: repeat.focus = true
            }

            PasswordField {
                id: repeat
                width: parent.width
                label: text !== "" && dialog.mismatch ? qsTr("Passwords do not match") : qsTr("Repeat new password")
                EnterKey.enabled: dialog.canAccept
                EnterKey.iconSource: "image://theme/icon-m-enter-accept"
                EnterKey.onClicked: dialog.accept()
            }
        }

        VerticalScrollDecorator {}
    }
}
