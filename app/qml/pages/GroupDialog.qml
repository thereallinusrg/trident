// SPDX-License-Identifier: AGPL-3.0-only
// New group (groups.create, Desktop's GroupAddForm without a picture) or, with `group`, Edit group (groups.rename and
// groups.setMembers, Desktop's two edit modals in one page). Name and members as in Whisperfish's
// qml/pages/NewGroup.qml; members are picked from contacts.list plus the group's current members, which may be
// contacts known only from groups. Accepting works like AddContactDialog: the RPC calls run first (acceptBlocked),
// then a new group's chat opens above `chats`, or an edited group pops back to its page.
import QtQuick 2.6
import Sailfish.Silica 1.0

Dialog {
    id: dialog

    property Item chats
    property var group          // a Group from groups.get; none for a new group
    property bool busy
    property string error

    property var contacts: []   // [{identity, name}]
    property var selected: ({}) // identity → true

    readonly property int selectedCount: Object.keys(selected).length

    canAccept: false

    onAcceptBlocked: save()

    function toggle(identity) {
        var next = {}
        for (var key in selected) {
            next[key] = true
        }
        if (next[identity]) {
            delete next[identity]
        } else {
            next[identity] = true
        }
        selected = next
    }

    function memberIdentities() {
        return Object.keys(selected)
    }

    function membersChanged() {
        var before = group.members.map(function (member) { return member.identity }).sort()
        return JSON.stringify(before) !== JSON.stringify(memberIdentities().sort())
    }

    function failed(message, rpcError) {
        busy = false
        error = message
        console.warn(message, rpcError.message)
    }

    function save() {
        if (busy) {
            return
        }
        busy = true
        error = ""
        var name = nameField.text.trim()
        if (!group) {
            rpc.call("groups.create", {name: name, members: memberIdentities()}, function (rpcError, result) {
                if (rpcError) {
                    failed(qsTr("Could not create the group"), rpcError)
                    return
                }
                pageStack.replaceAbove(chats, Qt.resolvedUrl("ConversationPage.qml"),
                                       {conversationId: result.conversationId, name: name})
            })
            return
        }
        var setMembers = function () {
            if (!membersChanged()) {
                pageStack.pop()
                return
            }
            rpc.call("groups.setMembers", {conversationId: group.conversationId, members: memberIdentities()},
                     function (rpcError) {
                if (rpcError) {
                    failed(qsTr("Could not change the members"), rpcError)
                    return
                }
                pageStack.pop()
            })
        }
        if (name === group.name) {
            setMembers()
            return
        }
        rpc.call("groups.rename", {conversationId: group.conversationId, name: name}, function (rpcError) {
            if (rpcError) {
                failed(qsTr("Could not rename the group"), rpcError)
                return
            }
            setMembers()
        })
    }

    Component.onCompleted: {
        var initial = {}
        if (group) {
            nameField.text = group.name
            for (var i = 0; i < group.members.length; i++) {
                initial[group.members[i].identity] = true
            }
        }
        selected = initial
        rpc.call("contacts.list", {}, function (rpcError, result) {
            if (rpcError) {
                console.warn("contacts.list failed:", rpcError.message)
                return
            }
            var all = result.slice()
            if (group) {
                var listed = {}
                for (var j = 0; j < result.length; j++) {
                    listed[result[j].identity] = true
                }
                for (var k = 0; k < group.members.length; k++) {
                    if (!listed[group.members[k].identity]) {
                        all.push(group.members[k])
                    }
                }
                all.sort(function (a, b) { return a.name.localeCompare(b.name) })
            }
            contacts = all
        })
    }

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        Column {
            id: column
            width: parent.width

            DialogHeader {
                acceptText: dialog.group ? qsTr("Save") : qsTr("Create")
                title: dialog.group ? qsTr("Edit group") : qsTr("New group")
            }

            TextField {
                id: nameField
                width: parent.width
                enabled: !dialog.busy
                focus: !dialog.group
                label: qsTr("Group name")
                placeholderText: label
                EnterKey.iconSource: "image://theme/icon-m-enter-close"
                EnterKey.onClicked: focus = false
            }

            BusyIndicator {
                anchors.horizontalCenter: parent.horizontalCenter
                size: BusyIndicatorSize.Medium
                running: dialog.busy
                visible: running
            }
            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                visible: text !== ""
                wrapMode: Text.Wrap
                color: Theme.errorColor
                text: dialog.error
            }

            SectionHeader {
                text: dialog.selectedCount > 0 ? qsTr("Members (%1)").arg(dialog.selectedCount) : qsTr("Members")
            }

            Repeater {
                model: dialog.contacts
                TextSwitch {
                    enabled: !dialog.busy
                    automaticCheck: false
                    checked: !!dialog.selected[modelData.identity]
                    text: modelData.name || modelData.identity
                    description: modelData.identity
                    onClicked: dialog.toggle(modelData.identity)
                }
            }

            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                visible: dialog.contacts.length === 0
                wrapMode: Text.Wrap
                color: Theme.secondaryHighlightColor
                text: qsTr("No contacts yet. Add some under New chat.")
            }
        }

        VerticalScrollDecorator {}
    }
}
