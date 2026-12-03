// SPDX-License-Identifier: AGPL-3.0-only
// A contact's or group's picture (RPC `Avatar`), round like Desktop's and Whisperfish's: the picture if there is one,
// else the initials in the receiver's color on a faint disc of it (Desktop: 15% background opacity).
import QtQuick 2.0
import Sailfish.Silica 1.0

Item {
    id: avatar

    property string color
    property string initials
    property string path

    width: Theme.itemSizeMedium
    height: width

    // Desktop's profile-picture-colors (src/sass/svelte-components/_theme.scss): light and dark theme shades.
    readonly property var lightShades: ({
        "yellow": "#f9a800", "amber": "#ff8f00", "orange": "#ef6c00", "deep-orange": "#d84315",
        "red": "#c62828", "pink": "#ad1457", "purple": "#ac24aa", "deep-purple": "#7b3ab7",
        "indigo": "#283593", "blue": "#1565c0", "light-blue": "#0288d1", "cyan": "#0097a7",
        "teal": "#00796b", "green": "#2e7d32", "light-green": "#7cb342", "olive": "#9e9d24"
    })
    readonly property var darkShades: ({
        "yellow": "#fff176", "amber": "#ffca28", "orange": "#ffa726", "deep-orange": "#ff7043",
        "red": "#ef5350", "pink": "#ec407a", "purple": "#ab47bc", "deep-purple": "#7e57d6",
        "indigo": "#6371ff", "blue": "#42a5f5", "light-blue": "#4fc3f7", "cyan": "#26c6da",
        "teal": "#26a69a", "green": "#66bb6a", "light-green": "#8bc34a", "olive": "#9e9d24"
    })
    readonly property color shade: (Theme.colorScheme === Theme.LightOnDark ? darkShades : lightShades)[color]
                                   || Theme.highlightColor

    readonly property bool showPicture: picture.status === Image.Ready

    Rectangle {
        anchors.fill: parent
        visible: !avatar.showPicture
        radius: width / 2
        color: Qt.rgba(avatar.shade.r, avatar.shade.g, avatar.shade.b, 0.15)

        Label {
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

    // Qt 5.6 can't clip to a circle without QtGraphicalEffects; a tiny shader does it. Threema's pictures are square.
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
