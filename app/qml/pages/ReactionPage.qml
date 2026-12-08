// SPDX-License-Identifier: AGPL-3.0-only
// "More…" from a message's reaction row: pick any single emoji. Desktop opens a full emoji picker; here a grid of
// common ones, and a field for anything else from the keyboard's emoji layout. The bridge checks that it is a single
// emoji (messages.react).
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page

    property string conversationId
    property string messageId
    // Emojis the user already reacted with: picking one of them withdraws it.
    property var ownReactions: []

    readonly property var emojis: [
        "👍", "👎", "❤️", "😂", "😮", "😢", "🙏", "👏",
        "🔥", "🎉", "😍", "😊", "🤔", "😅", "🙈", "💪",
        "👌", "🤣", "😘", "😎", "🥰", "😁", "🤷", "✅"
    ]

    function react(emoji) {
        var withdraw = ownReactions.indexOf(emoji) >= 0
        rpc.call("messages.react", {conversationId: conversationId, messageId: messageId, emoji: emoji,
                                    withdraw: withdraw}, function (error) {
            if (error) {
                Notices.show(rpc.errorText(error), Notice.Short)
            }
        })
        pageStack.pop()
    }

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height

        Column {
            id: column
            width: parent.width

            PageHeader { title: qsTr("React") }

            Grid {
                id: grid
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                columns: Math.floor(width / Theme.itemSizeMedium)

                Repeater {
                    model: page.emojis
                    BackgroundItem {
                        width: grid.width / grid.columns
                        height: Theme.itemSizeMedium
                        highlighted: down || page.ownReactions.indexOf(modelData) >= 0
                        onClicked: page.react(modelData)

                        Label {
                            textFormat: Text.PlainText
                            anchors.centerIn: parent
                            font.pixelSize: Theme.fontSizeExtraLarge
                            text: modelData
                        }
                    }
                }
            }

            TextField {
                id: other
                width: parent.width
                placeholderText: qsTr("Other emoji")
                label: qsTr("One emoji from the keyboard")
                EnterKey.enabled: text.trim() !== ""
                EnterKey.iconSource: "image://theme/icon-m-enter-accept"
                EnterKey.onClicked: page.react(text.trim())
            }
        }

        VerticalScrollDecorator {}
    }
}
