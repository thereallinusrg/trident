// SPDX-License-Identifier: AGPL-3.0-only
// An image message's full file (media.fetch part "file"), zoomable. GIFs and other animated images play.
import QtQuick 2.6
import Sailfish.Silica 1.0
import "../components"

Page {
    id: page

    property string conversationId
    property string messageId
    property bool animated
    property string fileName

    // Bound to media.revision so they're re-read when a fetch finishes.
    readonly property string path: media.revision >= 0 ? media.path(conversationId, messageId, "file") : ""
    readonly property bool failed: media.revision >= 0 && media.failed(conversationId, messageId, "file")

    allowedOrientations: Orientation.All

    Rectangle {
        anchors.fill: parent
        color: Theme.overlayBackgroundColor
        opacity: Theme.opacityHigh
    }

    PinchZoomImage {
        anchors.fill: parent
        visible: page.path !== ""
        source: page.path !== "" ? "file://" + page.path : ""
        isAnimated: page.animated

        // Whisperfish: "Export image" (ViewImagePage.qml).
        PullDownMenu {
            MenuItem {
                text: qsTr("Save to Downloads")
                onClicked: media.save(page.conversationId, page.messageId, page.fileName, false)
            }
        }
    }

    BusyLabel {
        text: qsTr("Downloading image")
        running: page.path === "" && !page.failed
    }

    Column {
        anchors.centerIn: parent
        width: parent.width - 2 * Theme.horizontalPageMargin
        spacing: Theme.paddingLarge
        visible: page.failed

        Label {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            color: Theme.highlightColor
            text: qsTr("The image could not be downloaded.")
        }
        Button {
            anchors.horizontalCenter: parent.horizontalCenter
            text: qsTr("Try again")
            onClicked: media.retry(page.conversationId, page.messageId, "file")
        }
    }
}
