// SPDX-License-Identifier: AGPL-3.0-only
// Group details (groups.get): members, and in the pull-down what Desktop's group details offer: edit (creator),
// leave (members), dissolve (creator), delete. Member list and pull-down as in Whisperfish's
// qml/pages/GroupProfilePage.qml; destructive actions behind a remorse timer.
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    id: page

    property string conversationId
    property string name
    property var group
    // The ConversationPage this page is attached to: its pin and archive.
    property var chat: null

    readonly property bool isCreator: !!group && !group.creator
    readonly property bool isLeft: !!group && group.isLeft

    ListModel { id: members }

    function chats() {
        return pageStack.find(function (p) { return p.objectName === "chats" })
    }

    function reload() {
        rpc.call("groups.get", {conversationId: conversationId}, function (error, result) {
            if (error) {
                console.warn("groups.get failed:", error.message)
                return
            }
            group = result
            name = result.name
            members.clear()
            var you = {name: qsTr("You"), identity: rpc.state.identity || "", contact: -1}
            if (result.creator) {
                members.append({name: result.creator.name || result.creator.identity, identity: result.creator.identity,
                                role: qsTr("Creator"), contact: -2})
                if (!result.isLeft) {
                    you.role = ""
                    members.append(you)
                }
            } else {
                you.role = qsTr("Creator")
                members.append(you)
            }
            for (var i = 0; i < result.members.length; i++) {
                var member = result.members[i]
                // `contact` indexes into group.members: a ListModel turns nested objects into models.
                members.append({name: member.name || member.identity, identity: member.identity, role: "", contact: i})
            }
        })
    }

    function contactAt(index) {
        return index === -2 ? group.creator : index >= 0 ? group.members[index] : undefined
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
            contentHeight: Theme.itemSizeMedium
            enabled: model.contact !== -1
            onClicked: pageStack.push(Qt.resolvedUrl("ContactPage.qml"), {contact: page.contactAt(model.contact)})

            Column {
                anchors {
                    left: parent.left
                    right: parent.right
                    leftMargin: Theme.horizontalPageMargin
                    rightMargin: Theme.horizontalPageMargin
                    verticalCenter: parent.verticalCenter
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    color: highlighted ? Theme.highlightColor : Theme.primaryColor
                    text: model.name
                }
                Label {
                    textFormat: Text.PlainText
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    color: highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    text: model.role !== "" ? model.role + " · " + model.identity : model.identity
                }
            }
        }

        VerticalScrollDecorator {}
    }

    RemorsePopup { id: remorse }
}
