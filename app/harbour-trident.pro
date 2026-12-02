# Silica frontend (docs/PLAN.md §4 task 10). Talks to trident-backend over RPC v0.
# Package, binary, .desktop and /usr/share names carry the harbour- prefix (Sailfish convention against
# clashes); the user-visible name is "Trident".
TARGET = harbour-trident
CONFIG += sailfishapp
QT += network

SOURCES += src/main.cpp src/rpcclient.cpp
HEADERS += src/rpcclient.h

DISTFILES += \
    qml/harbour-trident.qml \
    qml/cover/CoverPage.qml \
    qml/components/QrCode.qml \
    qml/pages/StatusPage.qml \
    qml/pages/LinkingPage.qml \
    qml/pages/UnlockPage.qml \
    qml/pages/ConversationListPage.qml \
    qml/pages/ConversationPage.qml
