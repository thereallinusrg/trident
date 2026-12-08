// SPDX-License-Identifier: AGPL-3.0-only
// A contact's or group's picture (RPC `Avatar`), round like Desktop's and Whisperfish's: the picture if there is one,
// else the initials in the receiver's color on a faint disc of it (Desktop: 15% background opacity).
import QtQuick 2.6
import Sailfish.Silica 1.0
import "../js/colors.js" as Colors

Item {
    id: avatar

    property string color
    property string initials
    property string path

    width: Theme.itemSizeMedium
    height: width

    readonly property color shade: Colors.shade(color, Theme.colorScheme === Theme.LightOnDark, Theme.highlightColor)

    readonly property bool showPicture: picture.status === Image.Ready

    Rectangle {
        anchors.fill: parent
        visible: !avatar.showPicture
        radius: width / 2
        color: Qt.rgba(avatar.shade.r, avatar.shade.g, avatar.shade.b, 0.15)

        Label {
            textFormat: Text.PlainText
            anchors.centerIn: parent
            color: avatar.shade
            font.pixelSize: avatar.height * 0.4
            font.bold: true
            text: avatar.initials
        }
    }

    Image {
        id: picture
        anchors.fill: parent
        visible: false
        asynchronous: true
        fillMode: Image.PreserveAspectCrop
        sourceSize.width: width
        sourceSize.height: height
        source: avatar.path !== "" ? "file://" + avatar.path : ""
    }

    // Qt 5.6 can't clip to a circle without QtGraphicalEffects; a tiny shader does it. Profile pictures arrive square.
    ShaderEffect {
        anchors.fill: parent
        visible: avatar.showPicture
        property variant source: picture
        fragmentShader: "
            varying highp vec2 qt_TexCoord0;
            uniform sampler2D source;
            uniform lowp float qt_Opacity;
            void main() {
                highp vec2 d = qt_TexCoord0 - vec2(0.5);
                lowp float inside = 1.0 - smoothstep(0.24, 0.25, dot(d, d));
                gl_FragColor = texture2D(source, qt_TexCoord0) * inside * qt_Opacity;
            }"
    }
}
