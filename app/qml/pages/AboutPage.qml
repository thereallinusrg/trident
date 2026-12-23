// SPDX-License-Identifier: AGPL-3.0-only
// Version, license and source (AGPL: every user can get the source), and credits; like Whisperfish's About.qml.
// No messenger name or logo here (CLAUDE.md).
import QtQuick 2.6
import Sailfish.Silica 1.0

Page {
    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        Column {
            id: column
            width: parent.width
            spacing: Theme.paddingLarge

            PageHeader { title: qsTr("About") }

            Image {
                anchors.horizontalCenter: parent.horizontalCenter
                source: "/usr/share/icons/hicolor/172x172/apps/harbour-trident.png"
                width: Theme.itemSizeHuge
                height: width
            }

            Label {
                textFormat: Text.PlainText
                anchors.horizontalCenter: parent.horizontalCenter
                font.pixelSize: Theme.fontSizeLarge
                color: Theme.highlightColor
                text: "Trident " + Qt.application.version
            }

            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                wrapMode: Text.Wrap
                horizontalAlignment: Text.AlignHCenter
                color: Theme.secondaryHighlightColor
                text: qsTr("An unofficial linked device for your Threema account, built on the AGPL-licensed "
                           + "backend of Threema Desktop.")
            }

            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                text: qsTr("Source code")
                onClicked: Qt.openUrlExternally("https://github.com/thereallinusrg/trident")
            }

            SectionHeader { text: qsTr("License") }
            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                wrapMode: Text.Wrap
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.secondaryColor
                text: qsTr("Trident is free software under the GNU Affero General Public License, version 3. You can "
                           + "get, change and share its source, including the bundled backend. The license texts are in "
                           + "/usr/share/licenses/harbour-trident-%1/.").arg(Qt.application.version)
            }

            SectionHeader { text: qsTr("Thanks") }
            Label {
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                wrapMode: Text.Wrap
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.secondaryColor
                textFormat: Text.StyledText
                linkColor: Theme.highlightColor
                text: qsTr("Much of the interface follows <a href=\"https://github.com/whisperfish/whisperfish\">"
                           + "Whisperfish</a>, a Signal client for Sailfish OS; the zoomable image viewer is its "
                           + "code (AGPL), and background mode works the way Whisperfish's does.")
                onLinkActivated: Qt.openUrlExternally(link)
            }
            Label {
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                wrapMode: Text.Wrap
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.secondaryColor
                textFormat: Text.StyledText
                linkColor: Theme.highlightColor
                text: qsTr("Starting when the phone starts works the way it does in "
                           + "<a href=\"https://github.com/penttimus/harbour-threesea\">Threesea</a>, a primary "
                           + "Threema client for Sailfish OS.")
                onLinkActivated: Qt.openUrlExternally(link)
            }
        }

        VerticalScrollDecorator {}
    }
}
