// SPDX-License-Identifier: AGPL-3.0-only
// This device's settings (settings.get / settings.update), laid out like Whisperfish's Settings.qml: Desktop's
// media setting, background mode, the password (change it, forget the saved copy), and the account and About pages in
// the pull-down menu.
import QtQuick 2.6
import Sailfish.Silica 1.0
import Nemo.Configuration 1.0

Page {
    id: page

    property var settings: null

    function apply(params) {
        rpc.call("settings.update", params, function (error, result) {
            if (error) {
                Notices.show(rpc.errorText(error), Notice.Short)
                return
            }
            page.settings = result
        })
    }

    Component.onCompleted: rpc.call("settings.get", {}, function (error, result) {
        if (!error) {
            page.settings = result
        }
    })

    SilicaFlickable {
        anchors.fill: parent
        contentHeight: column.height + Theme.paddingLarge

        PullDownMenu {
            MenuItem {
                text: qsTr("About Trident")
                onClicked: pageStack.push(Qt.resolvedUrl("AboutPage.qml"))
            }
            MenuItem {
                text: qsTr("Linked account")
                onClicked: pageStack.push(Qt.resolvedUrl("AccountPage.qml"))
            }
        }

        Column {
            id: column
            width: parent.width

            PageHeader { title: qsTr("Settings") }

            SectionHeader { text: qsTr("Language") }

            // The languages' own names, untranslated, as in the phone's language settings.
            ComboBox {
                label: qsTr("Language")
                description: appLanguage.restartNeeded ? qsTr("Applies after restarting Trident") : ""
                readonly property var values: ["", "en", "de", "gsw"]
                currentIndex: Math.max(0, values.indexOf(appLanguage.language))
                menu: ContextMenu {
                    MenuItem { text: qsTr("Phone language") }
                    MenuItem { text: "English" }
                    MenuItem { text: "Deutsch" }
                    MenuItem { text: "Schwiizerdütsch" }
                }
                onCurrentIndexChanged: appLanguage.language = values[currentIndex]
            }

            SectionHeader { text: qsTr("Media") }

            // Desktop: "Never download", "Download if smaller than 10 MB", "Always download".
            ComboBox {
                id: autoDownload
                enabled: page.settings !== null
                label: qsTr("Download received files")
                description: qsTr("Previews always download. Tap a file to download it.")
                readonly property var values: ["off", "restricted", "always"]
                currentIndex: page.settings ? values.indexOf(page.settings.autoDownload) : 1
                menu: ContextMenu {
                    MenuItem { text: qsTr("Never") }
                    MenuItem {
                        text: qsTr("If smaller than %1 MB").arg(page.settings ? page.settings.restrictedLimitMb : 10)
                    }
                    MenuItem { text: qsTr("Always") }
                }
                onCurrentIndexChanged: {
                    if (page.settings && values[currentIndex] !== page.settings.autoDownload) {
                        page.apply({autoDownload: values[currentIndex]})
                    }
                }
            }

            // #133: upstream notifies only for messages this device took from the server; when the phone is online it
            // usually does, and the bridge notifies for those as `reflected`. This phone's setting, so dconf.
            SectionHeader { text: qsTr("Notifications") }

            ConfigurationValue {
                id: notifyReflected
                key: "/apps/harbour-trident/notifyReflected"
                defaultValue: true
            }
            TextSwitch {
                automaticCheck: false
                checked: notifyReflected.value === true
                text: qsTr("Also when your phone got it first")
                description: qsTr("While Threema on your phone is online, it usually receives messages first and "
                                  + "passes them on to Trident. Turn this off if your phone notifies you already.")
                onClicked: notifyReflected.value = !checked
            }

            // Whisperfish's Settings.qml, "Autostart and Background": the switch and a Quit button (#30). The setting
            // is this phone's only, so it lives in dconf, not in settings.update; harbour-trident.qml applies it.
            SectionHeader { text: qsTr("Background") }

            ConfigurationValue {
                id: backgroundMode
                key: "/apps/harbour-trident/backgroundMode"
                defaultValue: false
            }
            TextSwitch {
                automaticCheck: false
                checked: backgroundMode.value === true
                text: qsTr("Keep running when closed")
                description: qsTr("Messages still arrive and show notifications after you close Trident. Uses more "
                                  + "battery.")
                onClicked: {
                    backgroundMode.value = !checked
                    if (backgroundMode.value !== true) {
                        startAtLogin.value = false
                    }
                }
            }
            // Task 44: the login unit (systemd/harbour-trident.service) reads this before it starts anything.
            ConfigurationValue {
                id: startAtLogin
                key: "/apps/harbour-trident/startAtLogin"
                defaultValue: false
            }
            TextSwitch {
                automaticCheck: false
                visible: backgroundMode.value === true
                checked: startAtLogin.value === true
                text: qsTr("Start when the phone starts")
                description: qsTr("Messages arrive even if you haven't opened Trident since. After a restart the phone "
                                  + "asks once for its lock code, so Trident can read its saved password.")
                onClicked: startAtLogin.value = !checked
            }
            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: backgroundMode.value === true
                text: qsTr("Quit Trident")
                onClicked: Qt.quit()
            }
            Item {
                width: 1
                height: Theme.paddingLarge
                visible: backgroundMode.value === true
            }

            SectionHeader { text: qsTr("Security") }

            Label {
                textFormat: Text.PlainText
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * Theme.horizontalPageMargin
                wrapMode: Text.Wrap
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.secondaryHighlightColor
                text: passwordStore.saved
                      ? qsTr("The password is saved in the device's keychain, so Trident unlocks by itself.")
                      : qsTr("The password is not saved; Trident asks for it on every start.")
            }
            // The Column has no spacing; without this the button touches the text above.
            Item {
                width: 1
                height: Theme.paddingLarge
            }
            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                text: qsTr("Change password")
                onClicked: pageStack.push(Qt.resolvedUrl("ChangePasswordDialog.qml"),
                                          {minPasswordLength: page.settings ? page.settings.minPasswordLength || 8 : 8})
            }
            Item {
                width: 1
                height: Theme.paddingMedium
                visible: passwordStore.saved
            }
            Button {
                anchors.horizontalCenter: parent.horizontalCenter
                visible: passwordStore.saved
                text: qsTr("Forget saved password")
                onClicked: passwordStore.forget()
            }
        }

        VerticalScrollDecorator {}
    }
}
