// SPDX-License-Identifier: AGPL-3.0-only
import QtQuick 2.6
import Sailfish.Silica 1.0
import Nemo.Configuration 1.0
import Nemo.KeepAlive 1.2
import Nemo.Notifications 1.0
import "components"
import "cover"
import "pages"

ApplicationWindow {
    id: window

    // Silica's own labels (PageHeader, MenuItem, SectionHeader, TextSwitch, ViewPlaceholder...) default to AutoText,
    // which renders markup and loads <img src> from remote names and quotes (#52). Jolla's apps set the same.
    // Our own Label/Text items set textFormat explicitly; scripts/check-qml.py enforces it.
    _defaultLabelFormat: Text.PlainText

    // The latest linking.events notification, kept here so LinkingPage sees events that arrive before it exists.
    property var linking: ({})
    // The saved password is tried once per backend start; after a failure the user types it. A backend that was
    // restarted (crash, #63) starts locked again and gets another try.
    property bool autoUnlockTried
    // Started by the login unit (background(), task 44) and no window opened since.
    property bool startedInBackground

    // A start in the background that can do nothing without the user quits: nothing linked, or locked without a saved
    // password. Once the window was opened it stays, as any start does.
    function leaveIfIdle() {
        if (startedInBackground && !appView.visible) {
            console.log("Nothing to do in the background, quitting")
            Qt.quit()
        }
    }

    // One top-level page per backend state; everything else is pushed on top of it.
    readonly property string statePage: {
        switch (rpc.state.state) {
        case "linking":
            return Qt.resolvedUrl("pages/LinkingPage.qml")
        case "locked":
            return Qt.resolvedUrl("pages/UnlockPage.qml")
        case "ready":
            return Qt.resolvedUrl("pages/ConversationListPage.qml")
        default:
            return Qt.resolvedUrl("pages/StatusPage.qml")
        }
    }
    property string shownPage: Qt.resolvedUrl("pages/StatusPage.qml")

    // The unlock state lives here, not in the pages: the state page is replaced while unlocking, and a callback
    // into a destroyed page is unsafe. `unlocking`: an unlock or the saved password's lookup is running.
    property bool unlocking
    property string unlockError
    signal unlockFailed()

    // A backend start up to ready (loading, the saved password, the key storage's Argon2id: ~7 s in all) took up to
    // a minute with the screen off, because the phone suspended in the middle (#136). Keep the CPU awake for it: from
    // each (re)start until ready, at most a minute, and not while the Secrets prompt or the password field waits for
    // the user.
    property bool starting: true
    KeepAlive {
        enabled: window.starting
    }
    Timer {
        interval: 60000
        running: window.starting
        onTriggered: window.starting = false
    }

    // `remember`: save the password on success. `saved`: it came from passwordStore, so forget it if it's wrong.
    function unlock(password, remember, saved) {
        unlocking = true
        unlockError = ""
        rpc.call("unlock", {password: password}, function (error) {
            unlocking = false
            if (!error) {
                if (remember) {
                    passwordStore.save(password)
                }
                return
            }
            console.log("unlock failed:", error.code, error.message)
            starting = false
            if (saved && error.code === -32001) { // WRONG_PASSWORD
                passwordStore.forget()
            }
            unlockError = rpc.errorText(error)
            unlockFailed()
        })
    }

    // device.unlink: on success the backend deletes the profile and restarts `unlinked`, which replaces every page.
    // `force`: delete the local data even if the device can't be removed from the account (#69).
    property bool unlinking
    // The last plain unlink failed; AccountPage then offers the forced one.
    property bool unlinkFailed
    function unlink(force) {
        unlinking = true
        rpc.call("device.unlink", {force: force === true}, function (error) {
            unlinking = false
            if (error) {
                console.warn("device.unlink failed:", error.message)
                unlinkFailed = true
                Notices.show(qsTr("Could not remove this device. Check the connection."), Notice.Long)
                return
            }
            unlinkFailed = false
            passwordStore.forget()
        })
    }

    // ChangePasswordDialog's answer (PLAN §4 task 33). Here, not in the dialog, because it closes before the backend
    // answers (docs/decisions/0006). A saved password is replaced with the new one.
    function changePassword(currentPassword, newPassword) {
        rpc.call("password.change", {currentPassword: currentPassword, newPassword: newPassword}, function (error) {
            if (error) {
                console.warn("password.change failed:", error.message)
                Notices.show(error.code === -32001 ? qsTr("The current password is wrong. The password was not changed.")
                                                   : qsTr("Could not change the password"), Notice.Long)
                return
            }
            if (passwordStore.saved) {
                passwordStore.save(newPassword)
            }
            Notices.show(qsTr("Password changed"), Notice.Short)
        })
    }

    function showStatePage() {
        if (statePage === shownPage || pageStack.busy) {
            return
        }
        shownPage = statePage
        pageStack.replaceAbove(null, statePage)
    }

    // Upstream's system dialogs waiting for an answer, oldest first (dialogs.list / dialogs.events, #53). The first
    // one is shown on top of whatever page is open; the next after it is answered.
    property var dialogs: []
    function showDialog() {
        if (pageStack.busy) {
            return
        }
        var shown = pageStack.find(function (page) { return page.objectName === "systemDialog" })
        if (shown && !dialogs.some(function (dialog) { return dialog.id === shown.dialog.id })) {
            // Answered elsewhere or closed by upstream.
            pageStack.pop(pageStack.previousPage(shown))
            return
        }
        if (!shown && dialogs.length > 0) {
            pageStack.push(Qt.resolvedUrl("pages/SystemDialogPage.qml"), {dialog: dialogs[0]})
        }
    }
    onDialogsChanged: showDialog()

    initialPage: Component { StatusPage {} }
    cover: Component {
        CoverPage {
            dialogWaiting: window.dialogs.length > 0
            onOpenRequested: window.activate()
        }
    }
    allowedOrientations: defaultAllowedOrientations

    onStatePageChanged: showStatePage()

    Connections {
        target: pageStack
        onBusyChanged: {
            window.showStatePage()
            window.showDialog()
        }
    }

    Connections {
        target: rpc
        onNotification: {
            if (method === "linking.events") {
                window.linking = params
            } else if (method === "dialogs.events") {
                window.dialogs = window.dialogs.concat([params])
            } else if (method === "dialogs.closed") {
                window.dialogs = window.dialogs.filter(function (dialog) { return dialog.id !== params.id })
            }
        }
        onConnectedChanged: {
            if (rpc.connected) {
                rpc.call("dialogs.list", {}, function (error, result) {
                    window.dialogs = error ? [] : result
                })
            } else {
                window.dialogs = []
                window.autoUnlockTried = false
                window.starting = true
            }
        }
        onStateChanged: {
            if (["ready", "unlinked", "linking", "error"].indexOf(rpc.state.state) !== -1) {
                window.starting = false
            }
            if (rpc.state.state !== "linking") {
                window.linking = {}
            } else {
                window.leaveIfIdle()
            }
            if (rpc.state.state === "locked" && !window.autoUnlockTried) {
                window.autoUnlockTried = true
                window.unlocking = true
                // Without a window, nothing else would retry a prompt that went away.
                passwordStore.load(!appView.visible)
            }
        }
    }

    Connections {
        target: passwordStore
        onLoaded: {
            window.unlocking = false
            secretsNotice.close()
            if (password !== "") {
                window.unlock(password, false, true)
            } else {
                window.starting = false
                window.leaveIfIdle()
            }
        }
        // After a boot the system asks for the device lock code before Secrets gives out the password. With no window
        // up, the prompt would come out of nowhere: say what it is for (Threesea's ADR 0010).
        onConfirmationNeeded: {
            window.starting = false
            if (!appView.visible) {
                secretsNotice.publish()
            }
        }
    }

    // Opens a chat from a notification: directly above the chat list, so Back goes there.
    function openConversation(conversationId) {
        activate()
        var current = pageStack.currentPage
        if (rpc.state.state !== "ready" || (current && current.conversationId === conversationId)) {
            return
        }
        var chats = pageStack.find(function (page) { return page.objectName === "chats" })
        if (chats) {
            pageStack.replaceAbove(chats, Qt.resolvedUrl("pages/ConversationPage.qml"),
                                   {conversationId: conversationId}, PageStackAction.Immediate)
        }
    }

    MessageNotifications {
        onOpenRequested: window.openConversation(conversationId)
    }

    // Background mode (#30, Settings; Whisperfish's "Background mode"): closing the window keeps the app and its backend
    // running, so messages still arrive and notify. Opt-in. A second launch or a notification shows the window again.
    ConfigurationValue {
        id: backgroundMode
        key: "/apps/harbour-trident/backgroundMode"
        defaultValue: false
    }
    Binding {
        target: guiApp
        property: "quitOnLastWindowClosed"
        value: backgroundMode.value !== true
    }
    // Start when the phone starts (task 44): the login unit only calls background() when this is on
    // (systemd/harbour-trident.service). Only offered with background mode on.
    ConfigurationValue {
        id: startAtLogin
        key: "/apps/harbour-trident/startAtLogin"
        defaultValue: false
    }
    Connections {
        target: notificationActions
        onShowRequested: window.activate()
        onBackgroundRequested: {
            if (appView.visible) {
                return
            }
            if (backgroundMode.value !== true || startAtLogin.value !== true) {
                console.log("background(): background mode or start at login is off, quitting")
                Qt.quit()
                return
            }
            window.startedInBackground = true
        }
        // Restarted by the package after an update (#128): only background mode decides.
        onUpdatedRequested: {
            if (appView.visible) {
                return
            }
            if (backgroundMode.value !== true) {
                console.log("updated(): background mode is off, quitting")
                Qt.quit()
                return
            }
            window.startedInBackground = true
        }
    }
    Connections {
        target: appView
        onVisibleChanged: {
            if (appView.visible) {
                window.startedInBackground = false
            }
        }
    }
    Notification {
        id: secretsNotice
        appName: "Trident"
        appIcon: "harbour-trident"
        summary: qsTr("Trident is starting")
        body: qsTr("Enter your device lock code when asked, so Trident can unlock with its saved password.")
        previewSummary: summary
        previewBody: body
    }

    // Pin, archive: the chat list's and the chat details' menus.
    Connections {
        target: conversations
        onFailed: Notices.show(message, Notice.Short)
    }

    // Here, not in a page: a save can finish after its page is gone.
    Connections {
        target: media
        onSaved: Notices.show(qsTr("Saved to Downloads"), Notice.Short)
        onSaveFailed: Notices.show(qsTr("Could not save %1").arg(fileName), Notice.Short)
    }
}
