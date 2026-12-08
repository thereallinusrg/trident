# Qt Test for ConversationModel, ConversationFilter and MessageModel (#60). Built and run by scripts/build-app.sh in
# the SDK image (sb2 runs the aarch64 binary); not part of the RPM.
TEMPLATE = app
TARGET = tst_models
QT = core qml network testlib
CONFIG += testcase c++11
INCLUDEPATH += ../src
SOURCES += tst_models.cpp ../src/conversationmodel.cpp ../src/messagemodel.cpp ../src/rpcclient.cpp
HEADERS += ../src/conversationmodel.h ../src/messagemodel.h ../src/rpcclient.h
