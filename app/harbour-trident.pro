# Silica frontend (docs/PLAN.md §4 task 10). Talks to trident-backend over RPC v1.
# Package, binary, .desktop and /usr/share names carry the harbour- prefix (Sailfish convention against
# clashes); the user-visible name is "Trident".
TARGET = harbour-trident
CONFIG += sailfishapp
SAILFISHAPP_ICONS = 86x86 108x108 128x128 172x172
QT += network dbus

# The RPM passes its version (packaging/rpm/harbour-trident.spec); About shows it.
isEmpty(VERSION): VERSION = 0.0.0
DEFINES += APP_VERSION=\\\"$$VERSION\\\"
PKGCONFIG += sailfishsecrets

SOURCES += src/main.cpp src/backendprocess.cpp src/conversationmodel.cpp src/mediafetcher.cpp src/mediapreparer.cpp \
    src/messagemodel.cpp src/notificationactions.cpp src/passwordstore.cpp \
    src/rpcclient.cpp
HEADERS += src/backendprocess.h src/conversationmodel.h src/mediafetcher.h src/mediapreparer.h src/messagemodel.h src/notificationactions.h src/passwordstore.h src/rpcclient.h

DISTFILES += \
    harbour-trident.desktop \
    notificationcategories/harbour-trident-message.conf \
    notificationcategories/harbour-trident-message-quiet.conf \
    qml/harbour-trident.qml \
    qml/cover/CoverPage.qml \
    qml/components/PinchZoomImage.qml \
    qml/components/QrCode.qml \
    qml/components/Avatar.qml \
    qml/components/BubbleBackground.qml \
    qml/components/MessageNotifications.qml \
    qml/js/colors.js \
    qml/pages/StatusPage.qml \
    qml/pages/LinkingPage.qml \
    qml/pages/UnlockPage.qml \
    qml/pages/ConversationListPage.qml \
    qml/pages/ConversationPage.qml \
    qml/pages/ContactsPage.qml \
    qml/pages/ContactPage.qml \
    qml/pages/AddContactDialog.qml \
    qml/pages/GroupDialog.qml \
    qml/pages/GroupPage.qml \
    qml/pages/AccountPage.qml \
    qml/pages/ViewImagePage.qml \
    qml/pages/ViewVideoPage.qml \
    qml/pages/ReactionPage.qml \
    qml/pages/ForwardDialog.qml \
    qml/pages/MessageDetailsPage.qml \
    qml/pages/SendFilesDialog.qml \
    qml/pages/SettingsPage.qml \
    qml/pages/SystemDialogPage.qml \
    qml/pages/AboutPage.qml

# Lipstick notification categories: sound, LED and banner for messages; the quiet one for muted-sound chats.
notificationcategories.files = notificationcategories/harbour-trident-message.conf \
    notificationcategories/harbour-trident-message-quiet.conf
notificationcategories.path = /usr/share/lipstick/notificationcategories
INSTALLS += notificationcategories
