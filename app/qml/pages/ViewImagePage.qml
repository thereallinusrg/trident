// SPDX-License-Identifier: AGPL-3.0-only
// A chat's images, swiped through like Whisperfish's ViewImageGalleryPage.qml: each image message's full file
// (media.fetch part "file"), zoomable (PinchZoomImage); swiping is off while zoomed. GIFs and other animated images
// play. Only the slides next to the current one exist, so only those are fetched.
import QtQuick 2.6
import Sailfish.Silica 1.0
import "../components"

Page {
    id: page

    property string conversationId
    // [{messageId, animated, fileName}], oldest first, and the one to show first.
    property var images: []
    property int index

    allowedOrientations: Orientation.All

    Rectangle {
        anchors.fill: parent
        color: Theme.overlayBackgroundColor
        opacity: Theme.opacityHigh
    }

    SlideshowView {
        id: slides
        anchors.fill: parent
        itemWidth: width
        itemHeight: height
        model: page.images
        currentIndex: page.index
        cacheItemCount: 1
        interactive: !(currentItem && currentItem.zoomed)

        delegate: Item {
            id: slide
            width: slides.itemWidth
            height: slides.itemHeight

            readonly property string messageId: modelData.messageId
            // Bound to media.revision so they're re-read when a fetch finishes.
            readonly property string path: media.revision >= 0 ? media.path(page.conversationId, messageId, "file") : ""
            readonly property bool failed: media.revision >= 0 && media.failed(page.conversationId, messageId, "file")
            readonly property bool zoomed: zoom.zoomed

            PinchZoomImage {
                id: zoom
                anchors.fill: parent
                visible: slide.path !== ""
                source: slide.path !== "" ? "file://" + slide.path : ""
                isAnimated: modelData.animated
                // Only the image in view plays.
                paused: !slide.PathView.isCurrentItem

                // Whisperfish: "Export image" (ViewImagePage.qml).
                PullDownMenu {
                    MenuItem {
                        text: qsTr("Save to Downloads")
                        onClicked: media.save(page.conversationId, slide.messageId, modelData.fileName, false)
                    }
                }
            }

            BusyLabel {
                text: qsTr("Downloading image")
                running: slide.path === "" && !slide.failed
            }

            Column {
                anchors.centerIn: parent
                width: parent.width - 2 * Theme.horizontalPageMargin
                spacing: Theme.paddingLarge
                visible: slide.failed

                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.Wrap
                    color: Theme.highlightColor
                    text: qsTr("The image could not be downloaded.")
                }
                Button {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: qsTr("Try again")
                    onClicked: media.retry(page.conversationId, slide.messageId, "file")
                }
            }
        }
    }

    // Whisperfish's "n / m" (ViewImageGalleryPage.qml).
    Label {
        textFormat: Text.PlainText
        anchors {
            top: parent.top
            topMargin: Theme.paddingLarge
            horizontalCenter: parent.horizontalCenter
        }
        visible: page.images.length > 1
        font.pixelSize: Theme.fontSizeSmall
        color: Theme.secondaryColor
        text: (slides.currentIndex + 1) + " / " + page.images.length
    }
}
