// SPDX-License-Identifier: AGPL-3.0-only
// Every page the QML test opens (#121), with the properties the app opens it with; the IDs are the fake backend's
// (backend/test/fake-backend.mjs). A page missing here isn't tested: tst_pages checks that each file in qml/pages is.
// `expect`: warnings that page is meant to cause (a part of a message the fake backend doesn't have).
.pragma library

var alex = {identity: "ALEX0001", name: "Alex Muster", nickname: "alex", verification: "fully-verified",
            activity: "active", conversationId: "c-ALEX0001"}

var pages = [
    {page: "ConversationListPage.qml"},
    {page: "ConversationPage.qml", properties: {conversationId: "c-ALEX0001", name: "Alex Muster"}},
    {page: "ConversationPage.qml", properties: {conversationId: "c-group-1", name: "Birthday party"}, label: "group chat"},
    {page: "ContactPage.qml", properties: {contact: alex}},
    {page: "GroupPage.qml", properties: {conversationId: "c-group-1", name: "Birthday party"}},
    {page: "GroupDialog.qml"},
    {page: "ContactsPage.qml"},
    {page: "AddContactDialog.qml"},
    {page: "ForwardDialog.qml", properties: {conversationId: "c-ALEX0001", messageId: "2"}},
    {page: "MessageDetailsPage.qml", properties: {conversationId: "c-ALEX0001", messageId: "12"}},
    {page: "ReactionPage.qml", properties: {conversationId: "c-ALEX0001", messageId: "1", ownReactions: ["👍"]}},
    {page: "ViewImagePage.qml", properties: {conversationId: "c-ALEX0001", index: 0, images: [
        {messageId: "4", animated: false, fileName: "summit.jpg"},
        {messageId: "6", animated: true, fileName: "6.gif"}]}},
    {page: "ViewVideoPage.qml", properties: {conversationId: "c-ALEX0001", messageId: "7", fileName: "clip.mp4"},
     expect: ["media.fetch failed for \"c-ALEX0001/7/file\""]},
    {page: "SendFilesDialog.qml", properties: {files: [
        {path: "/usr/share/icons/hicolor/172x172/apps/harbour-trident.png", fileName: "a.png", mediaType: "image/png"},
        {path: "/tmp/b.pdf", fileName: "b.pdf", mediaType: "application/pdf"}]}},
    {page: "LocationDialog.qml", properties: {conversationId: "c-ALEX0001"}},
    {page: "QrScanPage.qml"},
    {page: "CameraPage.qml", properties: {chat: null}},
    {page: "SystemDialogPage.qml", properties: {dialog: {id: "1", type: "server-alert", text: "A message from the server"}}},
    {page: "SystemDialogPage.qml", properties: {dialog: {id: "2", type: "connection-error", error: "client-was-dropped"}},
     label: "dropped"},
    {page: "SettingsPage.qml"},
    {page: "ChangePasswordDialog.qml"},
    {page: "AccountPage.qml"},
    {page: "AboutPage.qml"},
    {page: "StatusPage.qml"},
    {page: "UnlockPage.qml"},
    {page: "LinkingPage.qml"},
]
