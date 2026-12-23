# Silica frontend (docs/PLAN.md §4 task 10). Talks to trident-backend over RPC v1.
# Package, binary, .desktop and /usr/share names carry the harbour- prefix (Sailfish convention against
# clashes); the user-visible name is "Trident".
TARGET = harbour-trident
CONFIG += sailfishapp
SAILFISHAPP_ICONS = 86x86 108x108 128x128 172x172
QT += network dbus multimedia

# The RPM passes its version (packaging/rpm/harbour-trident.spec); About shows it.
isEmpty(VERSION): VERSION = 0.0.0
DEFINES += APP_VERSION=\\\"$$VERSION\\\"
PKGCONFIG += sailfishsecrets

SOURCES += src/main.cpp src/backendprocess.cpp src/conversationmodel.cpp src/language.cpp src/mediafetcher.cpp src/mediapreparer.cpp \
    src/messagemodel.cpp src/notificationactions.cpp src/passwordstore.cpp \
    src/rpcclient.cpp src/rpclistmodel.cpp src/voicerecorder.cpp
HEADERS += src/backendprocess.h src/conversationmodel.h src/language.h src/mediafetcher.h src/mediapreparer.h src/messagemodel.h src/notificationactions.h src/passwordstore.h src/rpcclient.h src/rpclistmodel.h src/voicerecorder.h

DISTFILES += \
    harbour-trident.desktop \
    systemd/harbour-trident.service \
    notificationcategories/harbour-trident-message.conf \
    notificationcategories/harbour-trident-message-quiet.conf \
    qml/harbour-trident.qml \
    qml/cover/CoverPage.qml \
    qml/components/PinchZoomImage.qml \
    qml/components/QrCode.qml \
    qml/components/Avatar.qml \
    qml/components/BubbleBackground.qml \
    qml/components/MessageNotifications.qml \
    qml/components/VerificationDots.qml \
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
    qml/pages/LocationDialog.qml \
    qml/pages/QrScanPage.qml \
    qml/pages/CameraPage.qml \
    qml/pages/ChangePasswordDialog.qml \
    qml/pages/SettingsPage.qml \
    qml/pages/SystemDialogPage.qml \
    qml/pages/AboutPage.qml

# Translations (#71). Not sailfishapp_i18n: that runs lupdate into the source tree at `make install`, and the build
# mounts app/ read-only. scripts/update-translations.sh runs lupdate; the build only compiles the .ts files.
TRANSLATIONS += translations/harbour-trident-de.ts translations/harbour-trident-gsw.ts
lrelease.input = TRANSLATIONS
lrelease.output = translations/${QMAKE_FILE_BASE}.qm
lrelease.commands = $$[QT_INSTALL_BINS]/lrelease -nounfinished ${QMAKE_FILE_IN} -qm ${QMAKE_FILE_OUT}
lrelease.CONFIG += no_link target_predeps
QMAKE_EXTRA_COMPILERS += lrelease
# libsailfishapp loads <TARGET>-<locale>.qm from here.
for(ts, TRANSLATIONS): qm.files += $$OUT_PWD/translations/$$basename(ts)
qm.files = $$replace(qm.files, \.ts$, .qm)
qm.path = /usr/share/$$TARGET/translations
qm.CONFIG += no_check_exist
INSTALLS += qm

# Lipstick notification categories: sound, LED and banner for messages; the quiet one for muted-sound chats.
notificationcategories.files = notificationcategories/harbour-trident-message.conf \
    notificationcategories/harbour-trident-message-quiet.conf
notificationcategories.path = /usr/share/lipstick/notificationcategories
INSTALLS += notificationcategories

# Start when the phone starts (docs/PLAN.md task 44): the user unit; the RPM enables it for every user's session, and it
# does nothing unless the setting is on.
systemduser.files = systemd/harbour-trident.service
systemduser.path = /usr/lib/systemd/user
INSTALLS += systemduser
