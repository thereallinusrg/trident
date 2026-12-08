// SPDX-License-Identifier: AGPL-3.0-only
// Shown while the backend is not reachable, starting, unlinked, unlocking or failed.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    readonly property string backendState: rpc.state.state || "connecting"
    // The backend keeps failing to start or run (#63); `backend` is null with TRIDENT_SOCKET.
    readonly property bool backendFailed: backendState === "connecting" && backend !== null && backend.failed
    property string callError

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height

        Column {
            id: column
            width: parent.width
            spacing: Theme.paddingLarge

            PageHeader { title: "Trident" }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                size: BusyIndicatorSize.Large
                running: (backendState === "connecting" && !backendFailed) || backendState === "unlocking"
                visible: running
            }

            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                wrapMode: Text.Wrap
                horizontalAlignment: Text.AlignHCenter
                color: Theme.highlightColor
                text: {
                    switch (backendState) {
                    case "connecting":
                        return backendFailed ? qsTr("The backend keeps stopping. Trident tries again by itself; "
                                                    + "the last error was:\n%1").arg(backend.lastError)
                                             : qsTr("Connecting to the backend…")
                    case "unlocking":
                        return qsTr("Unlocking…")
                    case "unlinked":
                        return qsTr("This device is not linked yet. Link it to your account on your phone.")
                    case "error":
                        return qsTr("The backend stopped with an error:\n%1").arg(rpc.state.error || "")
                    default:
                        return qsTr("Starting…")
                    }
                }
            }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: backendFailed
                text: qsTr("Try again")
                onClicked: backend.retry()
            }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: backendState === "unlinked"
                text: qsTr("Link this device")
                onClicked: rpc.call("linking.start", {}, function (error) {
                    callError = error ? rpc.errorText(error) : ""
                })
            }

            Label {
                textFormat: Text.PlainText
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
