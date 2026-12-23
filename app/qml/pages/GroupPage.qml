// SPDX-License-Identifier: AGPL-3.0-only
// Group details (groups.get): members, and in the pull-down what Desktop's group details offer: edit (creator),
// leave (members), dissolve (creator), delete. Member list and pull-down as in Whisperfish's
// qml/pages/GroupProfilePage.qml; destructive actions behind a remorse timer.
import QtQuick 2.6
import Sailfish.Silica 1.0
import harbour.trident 1.0
import "../components"

Page {
    id: page

    property string conversationId
    property string name
    property var group
    // The ConversationPage this page is attached to: its pin and archive.
    property var chat: null

    readonly property bool isCreator: !!group && !group.creator
    readonly property bool isLeft: !!group && group.isLeft

    // groups.get; the rows are the creator, you and the members, each {name, identity, role, contact}, where
    // `contact` is what ContactPage shows (none for you).
    RpcListModel {
        id: members
        client: rpc
        method: "groups.get"
        params: ({conversationId: page.conversationId})
        onResult: {
            page.group = result
            page.name = result.name
            var you = {name: qsTr("You"), identity: rpc.state.identity || "", role: "", contact: null}
            var rows = []
            if (result.creator) {
                rows.push({name: result.creator.name || result.creator.identity, identity: result.creator.identity,
                           role: qsTr("Creator"), contact: result.creator})
                if (!result.isLeft) {
                    rows.push(you)
                }
            } else {
                you.role = qsTr("Creator")
                rows.push(you)
            }
            for (var i = 0; i < result.members.length; i++) {
                var member = result.members[i]
                rows.push({name: member.name || member.identity, identity: member.identity, role: "", contact: member})
            }
            members.items = rows
        }
    }

    function chats() {
        return pageStack.find(function (p) { return p.objectName === "chats" })
    }

    function reload() {
        members.reload()
    }

    function run(method, params, failure, done) {
        rpc.call(method, params, function (error) {
            if (error) {
                console.warn(method, "failed:", error.message)
                Notices.show(failure, Notice.Short)
                return
            }
            done()
        })
    }

    function remove() {
        var params = {conversationId: conversationId}
        var method = "groups.delete"
        if (!isLeft) {
            method = isCreator ? "groups.disband" : "groups.leave"
            params.delete = true
        }
        var list = chats()
        var id = conversationId
        run(method, params, qsTr("Could not delete the group"), function () {
            // The conversation is gone; there is no event for that.
            conversations.remove(id)
            pageStack.pop(list)
        })
    }

    onStatusChanged: {
        if (status === PageStatus.Active) {
            reload()
        }
    }

    Connections {
        target: rpc
        onNotification: {
            if (method === "conversations.events" && params.conversation.id === page.conversationId) {
                page.reload()
            }
        }
    }

    SilicaListView {
        anchors.fill: parent
        model: members

        PullDownMenu {
            visible: !!page.group
            // The chat's visibility, as in the chat list's context menu.
            MenuItem {
                visible: page.chat !== null && page.chat.visibility !== "archived"
                text: page.chat !== null && page.chat.visibility === "pinned" ? qsTr("Unpin") : qsTr("Pin to top")
                onClicked: page.chat.setVisibility(page.chat.visibility === "pinned" ? "show" : "pinned")
            }
            MenuItem {
                visible: page.chat !== null
                text: page.chat !== null && page.chat.visibility === "archived" ? qsTr("Restore to chats") : qsTr("Archive")
                onClicked: page.chat.setVisibility(page.chat.visibility === "archived" ? "show" : "archived")
            }
            MenuItem {
                visible: page.chat !== null
                text: qsTr("Empty chat")
                onClicked: remorse.execute(qsTr("Emptying chat"), function () { page.chat.emptyChat() })
            }
            MenuItem {
                text: qsTr("Delete group")
                onClicked: remorse.execute(qsTr("Deleting group"), page.remove)
            }
            MenuItem {
                text: qsTr("Leave group")
                visible: !page.isLeft && !page.isCreator
                onClicked: remorse.execute(qsTr("Leaving group"), function () {
                    page.run("groups.leave", {conversationId: page.conversationId},
                             qsTr("Could not leave the group"), page.reload)
                })
            }
            MenuItem {
                text: qsTr("Dissolve group")
                visible: !page.isLeft && page.isCreator
                onClicked: remorse.execute(qsTr("Dissolving group"), function () {
                    page.run("groups.disband", {conversationId: page.conversationId},
                             qsTr("Could not dissolve the group"), page.reload)
                })
            }
            MenuItem {
                text: qsTr("Edit group")
                visible: !page.isLeft && page.isCreator
                onClicked: pageStack.push(Qt.resolvedUrl("GroupDialog.qml"), {group: page.group})
            }
        }

        header: Column {
            width: parent.width
            PageHeader {
                title: page.name || qsTr("Group")
                description: page.isLeft ? qsTr("You are no longer a member") : ""
            }
            SectionHeader {
                text: qsTr("Members (%1)").arg(members.count)
                visible: members.count > 0
            }
        }

        delegate: ListItem {
            readonly property var row: model.item
            contentHeight: Theme.itemSizeMedium
            enabled: !!row.contact
            onClicked: pageStack.push(Qt.resolvedUrl("ContactPage.qml"), {contact: row.contact})

            Column {
                anchors {
                    left: parent.left
                    right: dots.visible ? dots.left : parent.right
                    leftMargin: Theme.horizontalPageMargin
                    rightMargin: dots.visible ? Theme.paddingMedium : Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    color: highlighted ? Theme.highlightColor : Theme.primaryColor
                    text: row.name
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    color: highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    text: row.role !== "" ? row.role + " · " + row.identity : row.identity
                }
            }

            // The member's verification level, as in the chat header; none for you.
            VerificationDots {
                id: dots
                anchors {
                    right: parent.right
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                visible: !!row.contact
                level: row.contact ? row.contact.verification : ""
            }
        }

        VerticalScrollDecorator {}
    }

    RemorsePopup { id: remorse }
}
