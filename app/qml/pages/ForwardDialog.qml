// SPDX-License-Identifier: AGPL-3.0-only
// Forward a message to one or more chats, like Desktop's forward dialog: the user's contacts and groups
// (conversations.forwardTargets), by name, with a search field; Accept sends messages.forward.
import QtQuick 2.6
import Sailfish.Silica 1.0

Dialog {
    id: dialog

    property string conversationId
    property string messageId

    // conversationId → true for each selected chat.
    property var selected: ({})
    property int selectedCount: 0
    property bool loading: true
    property string error

    canAccept: selectedCount > 0

    property string query

    function toggle(id) {
        // A new object, so bindings on `selected` update.
        var next = {}
        for (var key in selected) {
            next[key] = true
        }
        if (next[id]) {
            delete next[id]
            selectedCount--
        } else {
            next[id] = true
            selectedCount++
        }
        selected = next
    }

    onQueryChanged: filter()

    function filter() {
        var query = dialog.query.trim().toLowerCase()
        shown.clear()
        for (var i = 0; i < all.length; i++) {
            var target = all[i]
            if (query === "" || target.name.toLowerCase().indexOf(query) >= 0
                    || (target.identity || "").toLowerCase().indexOf(query) >= 0) {
                shown.append({conversationId: target.conversationId, name: target.name,
                              identity: target.identity || "", isGroup: target.type === "group"})
            }
        }
    }

    property var all: []
    ListModel { id: shown }

    Component.onCompleted: {
        rpc.call("conversations.forwardTargets", {}, function (err, result) {
            loading = false
            if (err) {
                error = err.message
                return
            }
            all = result
            filter()
        })
    }

    onAccepted: {
        var ids = Object.keys(selected)
        rpc.call("messages.forward", {conversationId: conversationId, messageId: messageId, toConversationIds: ids},
                 function (err) {
            Notices.show(err ? qsTr("Could not forward: %1").arg(rpc.errorText(err))
                             : qsTr("Forwarded to %n chat(s)", "", ids.length), Notice.Short)
        })
    }

    SilicaListView {
        id: list
        // Otherwise the list gives focus to its current item whenever the search changes the rows, which takes it
        // from the SearchField in the header and closes the keyboard after every letter (#100).
        currentIndex: -1
        anchors.fill: parent
        model: shown

        header: Column {
            width: list.width

            DialogHeader {
                acceptText: dialog.selectedCount > 0 ? qsTr("Forward (%1)").arg(dialog.selectedCount) : qsTr("Forward")
            }
            SearchField {
                width: parent.width
                placeholderText: qsTr("Search")
                onTextChanged: dialog.query = text
            }
        }

        delegate: ListItem {
            readonly property bool checked: !!dialog.selected[model.conversationId]

            contentHeight: Theme.itemSizeMedium
            highlighted: down || checked
            onClicked: dialog.toggle(model.conversationId)

            HighlightImage {
                id: typeIcon
                x: Theme.horizontalPageMargin
                anchors.verticalCenter: parent.verticalCenter
                source: model.isGroup ? "image://theme/icon-m-users" : "image://theme/icon-m-person"
                highlighted: parent.highlighted
            }
            Column {
                anchors {
                    left: typeIcon.right
                    leftMargin: Theme.paddingLarge
                    right: check.left
                    rightMargin: Theme.paddingMedium
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    color: highlighted ? Theme.highlightColor : Theme.primaryColor
                    text: model.name || model.identity
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    visible: model.identity !== "" && model.identity !== model.name
                    font.pixelSize: Theme.fontSizeExtraSmall
                    color: Theme.secondaryColor
                    text: model.identity
                }
            }
            HighlightImage {
                id: check
                anchors {
                    right: parent.right
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                visible: parent.checked
                source: "image://theme/icon-m-acknowledge"
                highlighted: true
            }
        }

        ViewPlaceholder {
            enabled: !dialog.loading && shown.count === 0
            text: dialog.error !== "" ? dialog.error : qsTr("No chats to forward to")
        }
        BusyIndicator {
            anchors.centerIn: parent
            size: BusyIndicatorSize.Large
            running: dialog.loading
        }
        VerticalScrollDecorator {}
    }
}
