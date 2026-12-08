// SPDX-License-Identifier: AGPL-3.0-only
// Send the current position (#36): waits for a GPS fix, shows it, and sends it on accept. The message is a text with
// the coordinates and an OpenStreetMap link (messages.sendLocation), which Threema shows as a link and Desktop and
// Trident as a location.
import QtQuick 2.6
import QtPositioning 5.2
import Sailfish.Silica 1.0

Dialog {
    id: dialog

    property string conversationId

    readonly property var coordinate: positionSource.position.coordinate
    readonly property bool hasFix: positionSource.position.latitudeValid && positionSource.position.longitudeValid
    readonly property real accuracy: positionSource.position.horizontalAccuracyValid
                                     ? positionSource.position.horizontalAccuracy : -1

    canAccept: hasFix

    onAccepted: {
        var failure = qsTr("Could not send the location")
        rpc.call("messages.sendLocation", {conversationId: conversationId, lat: coordinate.latitude,
                                           lon: coordinate.longitude}, function (error) {
            if (error) {
                console.warn("messages.sendLocation failed:", error.message)
                Notices.show(failure, Notice.Short)
            }
        })
    }

    PositionSource {
        id: positionSource
        active: dialog.status === PageStatus.Active || dialog.status === PageStatus.Activating
        updateInterval: 1000
    }

    Column {
        width: parent.width
        spacing: Theme.paddingLarge

        DialogHeader {
            acceptText: qsTr("Send")
            title: qsTr("Current position")
        }

        BusyIndicator {
            anchors.horizontalCenter: parent.horizontalCenter
            size: BusyIndicatorSize.Large
            running: !dialog.hasFix && positionSource.valid
            visible: running
        }

        Label {
            x: Theme.horizontalPageMargin
            width: parent.width - 2 * Theme.horizontalPageMargin
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            color: Theme.highlightColor
            text: !positionSource.valid ? qsTr("Positioning is not available. Check that location is on in Settings.")
                  : dialog.hasFix ? dialog.coordinate.latitude.toFixed(6) + ", " + dialog.coordinate.longitude.toFixed(6)
                  : qsTr("Waiting for the position…")
        }

        Label {
            x: Theme.horizontalPageMargin
            width: parent.width - 2 * Theme.horizontalPageMargin
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            visible: dialog.hasFix
            color: Theme.secondaryHighlightColor
            font.pixelSize: Theme.fontSizeSmall
            //: How exact the position is, in meters
            text: dialog.accuracy >= 0 ? qsTr("Accurate to %1 m").arg(Math.round(dialog.accuracy))
                                       : qsTr("Accuracy unknown")
        }

        Label {
            x: Theme.horizontalPageMargin
            width: parent.width - 2 * Theme.horizontalPageMargin
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            color: Theme.secondaryColor
            font.pixelSize: Theme.fontSizeExtraSmall
            text: qsTr("Sent as a text with a map link. Threema shows it as a link; the position updates until you send.")
        }
    }
}
