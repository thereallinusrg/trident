// SPDX-License-Identifier: AGPL-3.0-only
// Opens each page of Pages.js in the real window once the fake backend is ready, gives it time to get its answers,
// opens and closes every context menu on it, and closes it again (#121; after Threesea's tests/pageload/Driver.qml).
import QtQuick 2.6
import Sailfish.Silica 1.0
import "Pages.js" as Pages

QtObject {
    id: driver

    readonly property var stack: window.pageStack
    property int next: 0
    property var page: null
    property var rows: []
    property var openRow: null
    property int baseDepth: 1

    function collect(item, wanted, into) {
        if (!item) {
            return into
        }
        if (wanted(item)) {
            into.push(item)
        }
        var children = item.children || []
        for (var i = 0; i < children.length; ++i) {
            collect(children[i], wanted, into)
        }
        // A ListView's delegates are children of its contentItem.
        if (item.contentItem && item.contentItem !== item) {
            collect(item.contentItem, wanted, into)
        }
        return into
    }

    function openPage() {
        if (next >= Pages.pages.length) {
            harness.finish()
            return
        }
        var entry = Pages.pages[next]
        next = next + 1
        harness.begin(entry.page + (entry.label ? " (" + entry.label + ")" : ""), entry.expect || [])
        page = stack.push(Qt.resolvedUrl(qmlDir + "/pages/" + entry.page), entry.properties || {},
                          PageStackAction.Immediate)
        if (!page) {
            console.warn("could not be opened")
        }
        step.run(1500, buildRows)
    }

    // Every row of the page's lists, not just those on the small screen here.
    function buildRows() {
        var lists = collect(page, function (item) { return item.cacheBuffer !== undefined }, [])
        for (var i = 0; i < lists.length; ++i) {
            lists[i].cacheBuffer = 20000
        }
        step.run(lists.length > 0 ? 1000 : 1, openMenus)
    }

    function openMenus() {
        if (page && stack.currentPage === page) {
            rows = collect(page, function (item) {
                return item.openMenu !== undefined && item.closeMenu !== undefined && !!item.menu
            }, [])
        } else {
            rows = []
        }
        harness.note(rows.length + " context menus")
        menus.start()
    }

    function closePage() {
        // Back to the chat list, also when the page closed itself or opened another.
        for (var i = 0; i < 10 && stack.depth > baseDepth; ++i) {
            stack.pop(undefined, PageStackAction.Immediate)
        }
        page = null
        step.run(300, openPage)
    }

    readonly property var menus: Timer {
        interval: 100
        repeat: true
        onTriggered: {
            if (driver.openRow) {
                driver.openRow.closeMenu()
            }
            driver.openRow = null
            if (driver.rows.length === 0) {
                stop()
                driver.closePage()
                return
            }
            driver.openRow = driver.rows.shift()
            driver.openRow.openMenu()
        }
    }

    readonly property var step: Timer {
        property var action
        function run(delay, then) {
            action = then
            interval = delay
            restart()
        }
        onTriggered: action()
    }

    // The app starts on the page for the backend's state; the pages are opened above the chat list.
    readonly property var start: Timer {
        running: true
        interval: 200
        repeat: true
        property int waited: 0
        onTriggered: {
            waited += interval
            if (rpc.state.state === "ready" && window.pageStack.depth > 0 && !window.pageStack.busy) {
                stop()
                harness.begin("start")
                driver.baseDepth = window.pageStack.depth
                step.run(1500, driver.openPage)
            } else if (waited > 60000) {
                stop()
                harness.begin("start")
                console.warn("the fake backend never became ready: " + JSON.stringify(rpc.state))
                harness.finish()
            }
        }
    }
}
