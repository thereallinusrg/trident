// SPDX-License-Identifier: AGPL-3.0-only
// Draws a QR code from the backend's {size, modules} (rpc-schema/v1.md, `Qr`), with a 4-module light margin.
import QtQuick 2.0

Canvas {
    property var qr

    readonly property int margin: 4

    width: 400
    height: width
    renderStrategy: Canvas.Cooperative
    onQrChanged: requestPaint()
    onWidthChanged: requestPaint()

    onPaint: {
        var context = getContext("2d")
        context.fillStyle = "white"
        context.fillRect(0, 0, width, height)
        if (!qr || !qr.size) {
            return
        }
        var count = qr.size + 2 * margin
        var cell = Math.floor(width / count)
        var offset = Math.floor((width - cell * count) / 2) + margin * cell
        context.fillStyle = "black"
        for (var y = 0; y < qr.size; y++) {
            for (var x = 0; x < qr.size; x++) {
                if (qr.modules.charAt(y * qr.size + x) === "1") {
                    context.fillRect(offset + x * cell, offset + y * cell, cell, cell)
                }
            }
        }
    }
}
