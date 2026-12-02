// SPDX-License-Identifier: AGPL-3.0-only
import QtQuick 2.0
import Sailfish.Silica 1.0
import "pages"

ApplicationWindow {
    id: window

    // The latest linking.events notification, kept here so LinkingPage sees events that arrive before it exists.
    property var linking: ({})
    // The saved password is tried once per start; after a failure the user types it.
    property bool autoUnlockTried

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

    // `unlock` for UnlockPage and LinkingPage. It lives here because the page is replaced while unlocking, before
    // the call returns, and a callback from a destroyed page can't reach `passwordStore`. `remember`: save the
    // password on success. `saved`: it came from passwordStore, so forget it if it's wrong.
    function unlock(password, remember, saved, done) {
        rpc.call("unlock", {password: password}, function (error) {
            if (!error && remember) {
                passwordStore.save(password)
            } else if (error && saved && error.code === -32001) { // WRONG_PASSWORD
                passwordStore.forget()
            }
            done(error)
        })
    }

    function showStatePage() {
        if (statePage === shownPage || pageStack.busy) {
            return
        }
        shownPage = statePage
        pageStack.replaceAbove(null, statePage)
    }

    initialPage: Component { StatusPage {} }
    cover: Qt.resolvedUrl("cover/CoverPage.qml")
    allowedOrientations: defaultAllowedOrientations

    onStatePageChanged: showStatePage()

    Connections {
        target: pageStack
        onBusyChanged: window.showStatePage()
    }

    Connections {
        target: rpc
        onNotification: {
            if (method === "linking.events") {
                window.linking = params
            }
        }
        onStateChanged: {
            if (rpc.state.state !== "linking") {
                window.linking = {}
            }
        }
    }
}
