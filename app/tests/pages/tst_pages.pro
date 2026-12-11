# The QML test (#121): every page against the fake backend, without a window system. Built and run by
# scripts/test-pages.sh in the SDK image; not part of the RPM.
TEMPLATE = app
TARGET = tst_pages
QT = core gui qml quick network dbus multimedia
CONFIG += c++11 link_pkgconfig
PKGCONFIG += sailfishsecrets
INCLUDEPATH += ../../src
SOURCES += main.cpp \
    ../../src/conversationmodel.cpp ../../src/language.cpp ../../src/mediafetcher.cpp ../../src/mediapreparer.cpp \
    ../../src/messagemodel.cpp ../../src/notificationactions.cpp ../../src/passwordstore.cpp ../../src/rpcclient.cpp \
    ../../src/rpclistmodel.cpp ../../src/voicerecorder.cpp
HEADERS += ../../src/conversationmodel.h ../../src/language.h ../../src/mediafetcher.h ../../src/mediapreparer.h \
    ../../src/messagemodel.h ../../src/notificationactions.h ../../src/passwordstore.h ../../src/rpcclient.h \
    ../../src/rpclistmodel.h ../../src/voicerecorder.h
