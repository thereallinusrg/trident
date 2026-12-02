// SPDX-License-Identifier: AGPL-3.0-only
// The linking flow, driven by linking.events (window.linking): QR code, emoji check, sync, new password.
import QtQuick 2.0
import Sailfish.Silica 1.0
import "../components"

Page {
    readonly property var linking: window.linking
    readonly property string step: linking.state || ""
    property string callError

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        Column {
            id: column
            width: parent.width
            spacing: Theme.paddingLarge

            PageHeader { title: qsTr("Link device") }

            Label {
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                wrapMode: Text.Wrap
                color: Theme.highlightColor
                text: {
                    switch (step) {
                    case "":
                        return qsTr("Starting…")
                    case "waiting-for-handshake":
                        return qsTr("On your phone, open the messenger, add a linked device and scan this code.")
                    case "nominated":
                        return qsTr("Does your phone show the same three emojis, in this order? Then confirm there.")
                    case "syncing":
                        return qsTr("Receiving your data from the phone…")
                    case "waiting-for-password":
                        return qsTr("Choose a password. It protects your messages on this device.")
                    case "registered":
                        return qsTr("Linked. Starting…")
                    case "error":
                        return qsTr("Linking failed: %1").arg(linking.message || linking.type || "")
                    default:
                        return step
                    }
                }
            }

            QrCode {
                anchors.horizontalCenter: parent.horizontalCenter
                width: Math.min(parent.width, parent.height || parent.width) - 2 * Theme.horizontalPageMargin
                visible: step === "waiting-for-handshake"
                qr: linking.qr
            }

            Label {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: step === "nominated"
                font.pixelSize: Theme.fontSizeHuge * 1.5
                text: (linking.emojis || []).join("  ")
            }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                size: BusyIndicatorSize.Large
                running: step === "" || step === "syncing" || step === "registered"
                visible: running
            }

            PasswordField {
                id: password
                width: parent.width
                visible: step === "waiting-for-password"
                label: qsTr("Password")
                EnterKey.iconSource: "image://theme/icon-m-enter-next"
                EnterKey.onClicked: repeat.focus = true
            }

            PasswordField {
                id: repeat
                width: parent.width
                visible: step === "waiting-for-password"
                label: password.text !== "" && text !== password.text ? qsTr("Passwords do not match") : qsTr("Repeat password")
                EnterKey.enabled: setPassword.enabled
                EnterKey.onClicked: setPassword.clicked(null)
            }

            TextSwitch {
                id: remember
                visible: step === "waiting-for-password"
                checked: true
                text: qsTr("Remember password")
                description: qsTr("Unlock without asking while the phone is unlocked.")
            }

            Button {
                id: setPassword
                anchors.horizontalCenter: parent.horizontalCenter
                visible: step === "waiting-for-password"
                enabled: password.text !== "" && repeat.text === password.text
                text: qsTr("Set password")
                onClicked: {
                    var typed = password.text
                    var keep = remember.checked
                    rpc.call("unlock", {password: typed}, function (error) {
                        if (!error && keep) {
                            passwordStore.save(typed)
                        }
                        callError = error ? error.message : ""
                    })
                }
            }

            Label {
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                visible: callError !== ""
                wrapMode: Text.Wrap
                color: Theme.errorColor
                text: callError
            }
        }
    }
}
