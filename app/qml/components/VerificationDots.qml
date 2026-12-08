// SPDX-License-Identifier: AGPL-3.0-only
// A contact's verification level as Threema shows it: three dots, one red (unverified), two orange (verified by the
// server), three green (verified in person); the others dim. Colors from Desktop's VerificationDots.svelte
// (svelte-components/_theme.scss, dark theme). The Threema Work colors need the contact's work flag, which the
// bridge doesn't send yet.
import QtQuick 2.6
import Sailfish.Silica 1.0

Row {
    id: dots

    // Contact.verification: "unverified", "server-verified" or "fully-verified".
    property string level
    property real dotSize: Theme.paddingMedium

    readonly property int filled: level === "fully-verified" ? 3 : level === "server-verified" ? 2 : 1
    readonly property color fillColor: level === "fully-verified" ? "#40e692"
                                     : level === "server-verified" ? "#ff8a00" : "#ff0000"

    spacing: dotSize * 0.4

    Repeater {
        model: 3
        Rectangle {
            width: dots.dotSize
            height: width
            radius: width / 2
            color: index < dots.filled ? dots.fillColor : Theme.rgba(Theme.primaryColor, 0.12)
        }
    }
}
