// SPDX-License-Identifier: AGPL-3.0-only
// A message bubble's background, like Whisperfish's (MessageDelegate.qml): faint, with two opposite corners rounded:
// top right and bottom left for your own messages, top left and bottom right for others'.
// Drawn as two clipped halves of a rounded Rectangle, each pushed past the edge where its corner stays square, so
// nothing overlaps (a faint colour would show the overlap) and no layer or shader is needed.
import QtQuick 2.0
import Sailfish.Silica 1.0

Item {
    id: root

    property bool outbound
    property bool highlighted
    property real radius: Theme.paddingLarge

    // Whisperfish's colours: your own messages fainter; the highlight colour while pressed.
    readonly property color fill: highlighted ? Theme.highlightBackgroundColor : Theme.secondaryColor
    readonly property real fillOpacity: Theme.opacityFaint * (highlighted ? (outbound ? 0.7 : 1.0)
                                                                          : (outbound ? 0.4 : 0.8))

    // Top half: outbound keeps the top left square, inbound the top right.
    Item {
        width: root.width
        height: Math.floor(root.height / 2)
        clip: true

        Rectangle {
            x: root.outbound ? -root.radius : 0
            width: root.width + root.radius
            height: root.height
            radius: root.radius
            color: root.fill
            opacity: root.fillOpacity
        }
    }
    // Bottom half: outbound keeps the bottom right square, inbound the bottom left.
    Item {
        y: Math.floor(root.height / 2)
        width: root.width
        height: root.height - y
        clip: true

        Rectangle {
            x: root.outbound ? 0 : -root.radius
            y: -parent.y
            width: root.width + root.radius
            height: root.height
            radius: root.radius
            color: root.fill
            opacity: root.fillOpacity
        }
    }
}
