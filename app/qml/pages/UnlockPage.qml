// SPDX-License-Identifier: AGPL-3.0-only
// Asks for the password of an existing profile (state `locked`), or unlocks with the saved one.
import QtQuick 2.0
import Sailfish.Silica 1.0

Page {
    property bool busy

    Component.onCompleted: {
        if (window.autoUnlockTried) {
            return
        }
        window.autoUnlockTried = true
        busy = true
        passwordStore.load(function (saved) {
            if (saved === "") {
                busy = false
                return
            }
            rpc.call("unlock", {password: saved}, function (error) {
                if (error && error.code === -32001) { // WRONG_PASSWORD
                    passwordStore.forget()
                }
                busy = false
            })
        })
    }

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height

        Column {
            id: column
            width: parent.width
            spacing: Theme.paddingLarge

            PageHeader { title: qsTr("Unlock") }

            PasswordField {
                id: password
                width: parent.width
                enabled: !busy
                focus: true
                label: rpc.state.error ? rpc.state.error : qsTr("Password")
                EnterKey.enabled: text !== "" && !busy
                EnterKey.onClicked: unlock.clicked(null)
            }

            TextSwitch {
                id: remember
                checked: true
                enabled: !busy
                text: qsTr("Remember password")
                description: qsTr("Unlock without asking while the phone is unlocked.")
            }

            Button {
                id: unlock
                anchors.horizontalCenter: parent.horizontalCenter
                enabled: password.text !== "" && !busy
                text: qsTr("Unlock")
                onClicked: {
                    busy = true
                    // The page is replaced while unlocking, so read it now, not in the callback.
                    var typed = password.text
                    var keep = remember.checked
                    rpc.call("unlock", {password: typed}, function (error) {
                        if (!error && keep) {
                            passwordStore.save(typed)
                        }
                        busy = false
                        if (error) {
                            password.text = ""
                        }
                    })
                }
            }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                running: busy
                visible: running
            }
        }
    }
}
