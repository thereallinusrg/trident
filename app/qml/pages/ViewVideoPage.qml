// SPDX-License-Identifier: AGPL-3.0-only
// A video message's file (media.fetch part "file"). Tap to play or pause. Modelled on Whisperfish's ViewVideoPage.qml.
import QtQuick 2.6
import QtMultimedia 5.6
import Sailfish.Silica 1.0

Page {
    id: page

    property string conversationId
    property string messageId
    property string fileName

    // Bound to media.revision so they're re-read when a fetch finishes.
    readonly property string path: media.revision >= 0 ? media.path(conversationId, messageId, "file") : ""
    readonly property bool failed: media.revision >= 0 && media.failed(conversationId, messageId, "file")
    readonly property bool playing: video.playbackState === MediaPlayer.PlayingState

    allowedOrientations: Orientation.All

    Rectangle {
        anchors.fill: parent
        color: Theme.overlayBackgroundColor
        opacity: Theme.opacityHigh
    }

    SilicaFlickable {
        anchors.fill: parent

        PullDownMenu {
            visible: !page.playing
            MenuItem {
                text: qsTr("Save to Downloads")
                onClicked: media.save(page.conversationId, page.messageId, page.fileName, false)
            }
        }

        Video {
            id: video
            anchors.fill: parent
            source: page.path !== "" ? "file://" + page.path : ""
            fillMode: VideoOutput.PreserveAspectFit
            autoPlay: true
        }

        MouseArea {
            anchors.fill: parent
            enabled: page.path !== ""
            onClicked: page.playing ? video.pause() : video.play()
        }

        IconButton {
            anchors.centerIn: parent
            visible: page.path !== "" && !page.playing && video.error === MediaPlayer.NoError
            icon.source: "image://theme/icon-l-play"
            onClicked: video.play()
        }
    }

    BusyLabel {
        text: qsTr("Downloading video")
        running: page.path === "" && !page.failed
    }

    Column {
        anchors.centerIn: parent
        width: parent.width - 2 * Theme.horizontalPageMargin
        spacing: Theme.paddingLarge
        visible: page.failed || video.error !== MediaPlayer.NoError

        Label {
            textFormat: Text.PlainText
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            color: Theme.highlightColor
            text: page.failed ? qsTr("The video could not be downloaded.")
                              : qsTr("The video can't be played.") + "\n" + video.errorString
        }
        Button {
            anchors.horizontalCenter: parent.horizontalCenter
            visible: page.failed
            text: qsTr("Try again")
            onClicked: media.retry(page.conversationId, page.messageId, "file")
        }
        Button {
            anchors.horizontalCenter: parent.horizontalCenter
            visible: !page.failed
            text: qsTr("Open in another app")
            onClicked: media.save(page.conversationId, page.messageId, page.fileName, true)
        }
    }
}
