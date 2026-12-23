// SPDX-License-Identifier: AGPL-3.0-only
// Scans a contact's QR code (#39): `3mid:<ID>,<public key in hex>`, the code Threema shows for an ID.
// Camera and decoding as in Whisperfish's AddDeviceQrScanner.qml: Jolla's Amber.QrFilter on the viewfinder.
import QtQuick 2.6
import QtMultimedia 5.6
import Sailfish.Silica 1.0
import Amber.QrFilter 1.0

Page {
    id: page

    // Emitted once with the scanned ID and key; the opener pops this page.
    signal scanned(string identity, string publicKey)

    property bool done
    property bool wrongCode

    allowedOrientations: Orientation.Portrait

    function parse(text) {
        var match = /^3mid:([A-Z0-9*][A-Z0-9]{7}),([0-9a-fA-F]{64})$/.exec(text.trim())
        if (match === null) {
            wrongCode = true
            qrFilter.clearResult()
            return
        }
        done = true
        camera.cameraState = Camera.UnloadedState
        scanned(match[1], match[2].toLowerCase())
    }

    Column {
        width: parent.width
        spacing: Theme.paddingLarge

        PageHeader {
            title: qsTr("Scan contact code")
        }

        VideoOutput {
            id: viewfinder
            anchors.horizontalCenter: parent.horizontalCenter
            width: parent.width - 2 * Theme.horizontalPageMargin
            height: width
            source: camera
            fillMode: VideoOutput.PreserveAspectCrop
            filters: [qrFilter]

            // Tap to focus again.
            MouseArea {
                anchors.fill: parent
                onClicked: {
                    camera.unlock()
                    camera.searchAndLock()
                }
            }

            BusyIndicator {
                anchors.centerIn: parent
                size: BusyIndicatorSize.Large
                running: camera.cameraStatus !== Camera.ActiveStatus && camera.errorCode === Camera.NoError
            }
        }

        Label {
            x: Theme.horizontalPageMargin
            width: parent.width - 2 * Theme.horizontalPageMargin
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            color: page.wrongCode || camera.errorCode !== Camera.NoError ? Theme.errorColor : Theme.highlightColor
            text: camera.errorCode !== Camera.NoError ? qsTr("The camera is not available.")
                  : page.wrongCode ? qsTr("This is not a Threema contact code.")
                  : qsTr("On the other phone, open the QR code of the Threema ID and hold it in front of the camera.")
        }
    }

    QrFilter {
        id: qrFilter
        active: !page.done
        onResultChanged: {
            if (result.length > 0 && !page.done) {
                page.parse(result)
            }
        }
    }

    Camera {
        id: camera
        position: Camera.BackFace
        captureMode: Camera.CaptureViewfinder
        flash.mode: Camera.FlashOff
        focus.focusMode: Camera.FocusContinuous
    }

    onStatusChanged: {
        if (status === PageStatus.Active && !done) {
            camera.start()
        } else if (status === PageStatus.Deactivating) {
            // Unloaded, not only stopped, as in CameraPage: released now rather than when garbage-collected.
            camera.cameraState = Camera.UnloadedState
        }
    }
    Component.onDestruction: camera.cameraState = Camera.UnloadedState
}
