// SPDX-License-Identifier: AGPL-3.0-only
// Takes a photo or records a video and sends it to the chat: the camera button in the chat's attach menu, like
// Whisperfish's camera button (qml/pages/CameraDialog.qml, which takes photos only). The file goes to <cache>/outbox/
// (MediaPreparer.capturePath), which the backend empties, and then through SendFilesDialog like a picked file; going
// back from that dialog returns here to take another.
// Video: H.264 and AAC in MP4 from the camera's own encoders (camerabin with gst-droid), at 720p so that a minute stays
// well under Threema's file limit, and so that upstream's mediabunny can repackage it into a video message
// (docs/decisions/0007).
import QtQuick 2.6
import QtMultimedia 5.6
import QtSensors 5.0
import Sailfish.Silica 1.0
import Nemo.KeepAlive 1.2

Page {
    id: page

    // The ConversationPage to send from and to return to.
    property Item chat
    property bool videoMode
    property bool frontCamera
    // A video stopped, its file not yet finished.
    property bool finishing
    property string videoPath
    // How far the phone is turned (clockwise, in degrees) from upright, for the picture's orientation.
    property int deviceRotation: 0

    readonly property bool recording: camera.videoRecorder.recorderState === CameraRecorder.RecordingState
    readonly property bool active: Qt.application.active && status === PageStatus.Active

    allowedOrientations: Orientation.Portrait
    backNavigation: !recording && !finishing

    // Off the screen the camera is unloaded, not only stopped: that releases the device at once. A camera only
    // stopped stays loaded until the page's Camera is garbage-collected, and that teardown, at some later moment,
    // ended the app (found on the Jolla: emptying a chat after taking a photo quit Trident).
    function release() {
        camera.cameraState = Camera.UnloadedState
    }

    onActiveChanged: {
        if (active) {
            camera.start()
        } else if (recording) {
            stopRecording()
        } else if (!finishing) {
            release()
        }
    }
    Component.onDestruction: release()

    function fail(message) {
        finishing = false
        Notices.show(message, Notice.Long)
    }

    // Switching mode or camera reloads it.
    function setVideoMode(on) {
        camera.stop()
        videoMode = on
        camera.start()
    }

    function switchCamera() {
        camera.stop()
        frontCamera = !frontCamera
        camera.start()
    }

    function shutter() {
        if (!videoMode) {
            var photo = mediaPreparer.capturePath("IMG", "jpg")
            if (photo === "") {
                fail(qsTr("Can't save the picture"))
                return
            }
            camera.imageCapture.captureToLocation(photo)
        } else if (recording) {
            stopRecording()
        } else {
            videoPath = mediaPreparer.capturePath("VID", "mp4")
            if (videoPath === "") {
                fail(qsTr("Can't save the video"))
                return
            }
            camera.videoRecorder.outputLocation = "file://" + videoPath
            camera.videoRecorder.record()
        }
    }

    function stopRecording() {
        finishing = true
        finishTimeout.restart()
        camera.videoRecorder.stop()
    }

    // The file is complete once the recorder has stopped and is no longer finalizing it.
    function checkVideo() {
        var recorder = camera.videoRecorder
        if (finishing && recorder.recorderState === CameraRecorder.StoppedState
                && (recorder.recorderStatus === CameraRecorder.LoadedStatus
                    || recorder.recorderStatus === CameraRecorder.UnloadedStatus)) {
            videoDone()
        }
    }

    function videoDone() {
        finishing = false
        finishTimeout.stop()
        var location = camera.videoRecorder.actualLocation.toString().replace(/^file:\/\//, "")
        captured(location !== "" ? decodeURIComponent(location) : videoPath, "video/mp4")
    }

    function captured(path, mediaType) {
        if (!active) {
            release()
        }
        var dialog = pageStack.push(Qt.resolvedUrl("SendFilesDialog.qml"), {
            files: [{path: path, fileName: path.split("/").pop(), mediaType: mediaType}],
            acceptDestination: chat,
            acceptDestinationAction: PageStackAction.Pop
        })
        var chatPage = chat
        dialog.accepted.connect(function () { chatPage.sendFiles(dialog.result) })
    }

    // If the recorder never reports the end, the file is as finished as it gets.
    Timer {
        id: finishTimeout
        interval: 10000
        onTriggered: {
            if (page.finishing) {
                page.videoDone()
            }
        }
    }

    DisplayBlanking {
        preventBlanking: page.recording
    }

    OrientationSensor {
        active: page.active
        onReadingChanged: {
            switch (reading.orientation) {
            case OrientationReading.TopUp: page.deviceRotation = 0; break
            case OrientationReading.RightUp: page.deviceRotation = 90; break
            case OrientationReading.TopDown: page.deviceRotation = 180; break
            case OrientationReading.LeftUp: page.deviceRotation = 270; break
            }
        }
    }

    Camera {
        id: camera
        position: page.frontCamera ? Camera.FrontFace : Camera.BackFace
        captureMode: page.videoMode ? Camera.CaptureVideo : Camera.CaptureStillImage
        flash.mode: Camera.FlashOff
        exposure.exposureMode: Camera.ExposureAuto
        // The sensor's mounting angle plus the phone's turn (mirrored for the front camera), as EXIF orientation;
        // MediaPreparer turns the picture upright from it.
        metaData.orientation: page.frontCamera ? (720 + camera.orientation - page.deviceRotation) % 360
                                               : (camera.orientation + page.deviceRotation) % 360

        imageCapture.onImageSaved: page.captured(path, "image/jpeg")
        imageCapture.onCaptureFailed: page.fail(message)

        videoRecorder {
            resolution: Qt.size(1280, 720)
            frameRate: 30
            videoCodec: "video/x-h264"
            audioCodec: "audio/mpeg, mpegversion=(int)4"
            audioSampleRate: 48000
            audioChannels: 1
            mediaContainer: "video/quicktime, variant=(string)iso"
            onRecorderStateChanged: page.checkVideo()
            onRecorderStatusChanged: page.checkVideo()
            onErrorCodeChanged: {
                if (camera.videoRecorder.errorCode !== CameraRecorder.NoError) {
                    page.fail(camera.videoRecorder.errorString)
                }
            }
        }

        onError: page.fail(errorString)
    }

    Rectangle {
        anchors.fill: parent
        color: "black"
    }

    VideoOutput {
        id: viewfinder
        anchors.fill: parent
        source: camera
        fillMode: VideoOutput.PreserveAspectFit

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
            running: page.finishing
                     || (camera.cameraStatus !== Camera.ActiveStatus && camera.errorCode === Camera.NoError)
        }
    }

    Label {
        textFormat: Text.PlainText
        anchors.centerIn: parent
        width: parent.width - 2 * Theme.horizontalPageMargin
        visible: camera.errorCode !== Camera.NoError
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: Theme.errorColor
        text: qsTr("The camera is not available.")
    }

    // The recording's length, like the voice message's in the compose bar.
    Label {
        textFormat: Text.PlainText
        anchors {
            top: parent.top
            topMargin: Theme.paddingLarge
            horizontalCenter: parent.horizontalCenter
        }
        visible: page.recording
        color: Theme.errorColor
        font.pixelSize: Theme.fontSizeLarge
        text: {
            var seconds = Math.floor(camera.videoRecorder.duration / 1000)
            return Math.floor(seconds / 60) + ":" + ("0" + seconds % 60).slice(-2)
        }
    }

    Item {
        anchors {
            left: parent.left
            right: parent.right
            bottom: parent.bottom
            bottomMargin: Theme.paddingLarge
        }
        height: shutterButton.height

        IconButton {
            anchors {
                left: parent.left
                leftMargin: Theme.horizontalPageMargin
                verticalCenter: parent.verticalCenter
            }
            enabled: !page.recording && !page.finishing
            icon.source: page.videoMode ? "image://theme/icon-camera-camera-mode" : "image://theme/icon-camera-video"
            onClicked: page.setVideoMode(!page.videoMode)
        }

        IconButton {
            id: shutterButton
            anchors.horizontalCenter: parent.horizontalCenter
            enabled: !page.finishing && (page.videoMode ? camera.videoRecorder.recorderStatus >= CameraRecorder.LoadedStatus
                                                         : camera.imageCapture.ready)
            icon.source: !page.videoMode ? "image://theme/icon-camera-shutter"
                         : page.recording ? "image://theme/icon-camera-video-shutter-off"
                         : "image://theme/icon-camera-video-shutter-on"
            onClicked: page.shutter()
        }

        IconButton {
            anchors {
                right: parent.right
                rightMargin: Theme.horizontalPageMargin
                verticalCenter: parent.verticalCenter
            }
            visible: QtMultimedia.availableCameras.length > 1
            enabled: !page.recording && !page.finishing
            icon.source: "image://theme/icon-camera-switch"
            onClicked: page.switchCamera()
        }
    }
}
