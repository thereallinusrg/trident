// SPDX-License-Identifier: AGPL-3.0-only
// One of upstream's system dialogs (dialogs.events, #53), worded after Desktop's
// (app/ui/components/partials/system-dialog/). Back is off: each needs an explicit answer.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page
    objectName: "systemDialog"

    property var dialog: ({})
    readonly property string kind: dialog.type === "connection-error" ? dialog.error : (dialog.type || "")
    // The phone removed this device: it can't drop itself any more, so its data goes without asking the server.
    readonly property bool dropped: kind === "client-was-dropped" || kind === "device-slot-state-mismatch"
    readonly property bool relink: dropped || kind === "device-cookie-mismatch"
                                   || kind === "device-protocols-incompatible" || kind === "unrecoverable-state"
    property bool answered

    backNavigation: false

    function respond(action) {
        if (answered) {
            return
        }
        answered = true
        // No callback: the page is gone by the time it would run.
        rpc.call("dialogs.respond", {id: dialog.id, action: action})
        // Without waiting for dialogs.closed; the window then pops this page and shows the next dialog.
        var id = dialog.id
        window.dialogs = window.dialogs.filter(function (other) { return other.id !== id })
    }

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        Column {
            id: column
            width: parent.width
            spacing: Theme.paddingLarge

            PageHeader {
                title: {
                    switch (page.kind) {
                    case "server-alert":
                        return qsTr("Message from server")
                    case "device-cookie-mismatch":
                        return qsTr("Connection from another device")
                    case "device-protocols-incompatible":
                        return qsTr("Incompatible Threema app on your phone")
                    case "unrecoverable-state":
                        return qsTr("Unrecoverable state")
                    default:
                        return qsTr("Connection failed")
                    }
                }
            }

            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                wrapMode: Text.Wrap
                color: Theme.highlightColor
                text: {
                    switch (page.kind) {
                    case "client-was-dropped":
                        return qsTr("This device has been unlinked, so it can't send or receive new messages.")
                               + "\n\n" + qsTr("To use it again, remove its data and link it again. Your phone keeps "
                                               + "everything.")
                    case "device-slot-state-mismatch":
                        return qsTr("Due to an unexpected error, this device must be linked again.")
                    case "client-update-required":
                        return qsTr("This version is no longer supported by the server (outdated protocol version). "
                                    + "Update Trident to continue.")
                    case "mediator-update-required":
                        return qsTr("The server uses an outdated protocol version and must be updated first. "
                                    + "Please contact the server's administrator.")
                    case "server-alert":
                        return page.dialog.text || ""
                    case "device-cookie-mismatch":
                        return qsTr("The server has detected a connection from a different device with the same ID. "
                                    + "If you haven't used your ID on another device recently, contact Threema support.")
                               + "\n\n" + qsTr("If you have, link this device again. Your phone keeps your messages.")
                    case "device-protocols-incompatible":
                        return qsTr("The Threema app on your phone is not compatible with this version. Update Threema "
                                    + "on your phone and link this device again.")
                    case "unrecoverable-state":
                        return qsTr("The data on this device is in an unrecoverable state. To prevent data loss, it "
                                    + "can't send or receive new messages. Link this device again to continue.")
                    default:
                        return ""
                    }
                }
            }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: page.relink
                enabled: !window.unlinking
                text: qsTr("Remove data and link again")
                onClicked: remorse.execute(qsTr("Removing data"), function () { window.unlink(page.dropped) })
            }

            // The server could not be told; offer what the account page offers (#69).
            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: page.relink && !page.dropped && window.unlinkFailed
                enabled: !window.unlinking
                text: qsTr("Remove data from this device only")
                onClicked: remorse.execute(qsTr("Removing data"), function () { window.unlink(true) })
            }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: page.kind === "mediator-update-required"
                text: qsTr("Reconnect")
                onClicked: page.respond("confirmed")
            }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                text: page.relink || page.kind === "mediator-update-required" ? qsTr("Ignore") : qsTr("OK")
                enabled: !window.unlinking
                onClicked: page.respond("dismissed")
            }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                size: BusyIndicatorSize.Medium
                running: window.unlinking
                visible: running
            }
        }
    }

    RemorsePopup { id: remorse }
}
