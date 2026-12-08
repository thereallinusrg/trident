// SPDX-License-Identifier: AGPL-3.0-only
// Linked account: own ID, this device's name (Desktop: Settings > Devices) and "Remove ID and data"
// (Desktop: Settings > Profile, DeleteProfileModal.svelte), which unlinks and resets Trident to the linking screen.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page

    property string identity
    property string deviceName
    property bool renaming

    function rename() {
        var name = nameField.text.trim()
        if (name === "" || name === deviceName || renaming) {
            return
        }
        renaming = true
        rpc.call("device.rename", {name: name}, function (error) {
            renaming = false
            if (error) {
                console.warn("device.rename failed:", error.message)
                Notices.show(qsTr("Could not rename this device"), Notice.Short)
                nameField.text = deviceName
                return
            }
            deviceName = name
        })
    }

    Component.onCompleted: rpc.call("profile.get", {}, function (error, result) {
        if (error) {
            console.warn("profile.get failed:", error.message)
            return
        }
        identity = result.identity
        deviceName = result.deviceName
        nameField.text = result.deviceName
    })

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        Column {
            id: column
            width: parent.width

            PageHeader { title: qsTr("Linked account") }

            TextField {
                width: parent.width
                readOnly: true
                label: qsTr("Your ID")
                text: page.identity
            }

            SectionHeader { text: qsTr("This device") }

            TextField {
                id: nameField
                width: parent.width
                enabled: !page.renaming && page.deviceName !== ""
                label: qsTr("Device name, shown on your phone")
                placeholderText: qsTr("Device name")
                EnterKey.enabled: text.trim() !== ""
                EnterKey.iconSource: "image://theme/icon-m-enter-accept"
                EnterKey.onClicked: {
                    page.rename()
                    focus = false
                }
                onActiveFocusChanged: {
                    if (!activeFocus) {
                        page.rename()
                    }
                }
            }

            SectionHeader { text: qsTr("Remove") }

            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                wrapMode: Text.Wrap
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.secondaryHighlightColor
                text: qsTr("Removes this device from your account and deletes all chats and data on it. " +
                           "Your phone keeps everything. Afterwards Trident starts fresh and can be linked again.")
            }

            Item { width: 1; height: Theme.paddingLarge }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                enabled: !window.unlinking
                text: qsTr("Remove ID and data")
                onClicked: remorse.execute(qsTr("Removing ID and data"), function () { window.unlink() })
            }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                size: BusyIndicatorSize.Medium
                running: window.unlinking
                visible: running
            }

            // Offline, or the phone already removed this device: delete the data anyway (#69).
            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                visible: window.unlinkFailed
                wrapMode: Text.Wrap
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.secondaryHighlightColor
                text: qsTr("This device could not be removed from your account. You can still delete its data. " +
                           "Your phone may then keep listing Trident under linked devices; remove it there.")
            }

            // The Column has no spacing; without this the button touches the text above.
            Item {
                width: 1
                height: Theme.paddingLarge
                visible: window.unlinkFailed
            }
            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: window.unlinkFailed
                enabled: !window.unlinking
                text: qsTr("Remove data from this device only")
                onClicked: remorse.execute(qsTr("Removing data"), function () { window.unlink(true) })
            }
        }

        VerticalScrollDecorator {}
    }

    RemorsePopup { id: remorse }
}
