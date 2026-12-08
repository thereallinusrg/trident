// SPDX-License-Identifier: AGPL-3.0-only
// The picked files before sending, like Desktop's media message dialog (ud/app/ui/modal/media-message/): a caption
// per file, and "send as file" for images (sent unscaled, as a file message; upstream's `sendAsFile`). One message
// per file. Videos and audio always go as files for now (rpc-schema/v1.md, SendFile).
import QtQuick 2.6
import Sailfish.Silica 1.0

Dialog {
    id: dialog

    // [{path, fileName, mediaType}]
    property var files: []
    // [{path, fileName, caption, sendAsFile}], set on accept.
    property var result: []

    ListModel { id: fileModel }

    Component.onCompleted: {
        for (var i = 0; i < files.length; i++) {
            fileModel.append({path: files[i].path, fileName: files[i].fileName, mediaType: files[i].mediaType || "",
                          caption: "", sendAsFile: false})
        }
    }

    canAccept: fileModel.count > 0
    onAccepted: {
        var list = []
        for (var i = 0; i < fileModel.count; i++) {
            var f = fileModel.get(i)
            list.push({path: f.path, fileName: f.fileName, caption: f.caption.trim(), sendAsFile: f.sendAsFile})
        }
        result = list
    }

    SilicaListView {
        anchors.fill: parent
        model: fileModel

        header: DialogHeader {
            acceptText: qsTr("Send")
            title: qsTr("%n file(s)", "", fileModel.count)
        }

        delegate: ListItem {
            id: row
            contentHeight: column.height + Theme.paddingMedium
            readonly property bool isImage: model.mediaType.indexOf("image/") === 0
            readonly property bool isVideo: model.mediaType.indexOf("video/") === 0
            readonly property bool alwaysFile: model.mediaType.indexOf("audio/") === 0

            menu: ContextMenu {
                MenuItem {
                    text: qsTr("Remove")
                    onClicked: fileModel.remove(index)
                }
            }

            Image {
                id: preview
                x: Theme.horizontalPageMargin
                y: Theme.paddingMedium
                width: Theme.itemSizeLarge
                height: width
                fillMode: Image.PreserveAspectCrop
                asynchronous: true
                autoTransform: true
                clip: true
                sourceSize.width: width
                sourceSize.height: height
                source: row.isImage ? "file://" + model.path : Theme.iconForMimeType(model.mediaType)
            }

            Column {
                id: column
                anchors {
                    left: preview.right
                    right: parent.right
                    leftMargin: Theme.paddingMedium
                }
                y: Theme.paddingMedium

                Label {
                    textFormat: Text.PlainText
                    x: Theme.paddingMedium
                    width: parent.width - 2 * Theme.paddingMedium
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeSmall
                    text: model.fileName
                }
                TextField {
                    width: parent.width
                    placeholderText: qsTr("Caption")
                    label: qsTr("Caption")
                    text: model.caption
                    onTextChanged: model.caption = text
                    EnterKey.iconSource: "image://theme/icon-m-enter-close"
                    EnterKey.onClicked: focus = false
                }
                TextSwitch {
                    visible: row.isImage || row.isVideo
                    text: qsTr("Send as file")
                    description: row.isVideo ? qsTr("Not played in the chat")
                                             : qsTr("Original quality, not shown as a picture")
                    checked: model.sendAsFile
                    onCheckedChanged: model.sendAsFile = checked
                }
                Label {
                    textFormat: Text.PlainText
                    visible: row.alwaysFile
                    x: Theme.paddingMedium
                    width: parent.width - 2 * Theme.paddingMedium
                    wrapMode: Text.Wrap
                    font.pixelSize: Theme.fontSizeExtraSmall
                    color: Theme.secondaryHighlightColor
                    text: qsTr("Sent as a file")
                }
            }
        }

        VerticalScrollDecorator {}
    }
}
