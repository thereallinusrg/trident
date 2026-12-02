# Silica frontend (docs/PLAN.md §4 task 10). Talks to trident-backend over RPC v0.
TARGET = trident
CONFIG += sailfishapp
QT += network

SOURCES += src/main.cpp src/rpcclient.cpp
HEADERS += src/rpcclient.h

DISTFILES += \
    qml/trident.qml \
    qml/cover/CoverPage.qml \
    qml/components/QrCode.qml \
    qml/pages/StatusPage.qml \
    qml/pages/LinkingPage.qml \
    qml/pages/UnlockPage.qml \
    qml/pages/ConversationListPage.qml \
    qml/pages/ConversationPage.qml
