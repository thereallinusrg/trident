// SPDX-License-Identifier: AGPL-3.0-only
// Asks for the password of an existing profile (state `locked`).
import QtQuick 2.0
import Sailfish.Silica 1.0

Page {
    property bool busy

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

            Button {
                id: unlock
                anchors.horizontalCenter: parent.horizontalCenter
                enabled: password.text !== "" && !busy
                text: qsTr("Unlock")
                onClicked: {
                    busy = true
                    rpc.call("unlock", {password: password.text}, function (error) {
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
