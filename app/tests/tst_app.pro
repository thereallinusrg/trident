# Qt Tests for the app's C++ (#60, #73): the models and RpcClient. Built and run by scripts/build-app.sh in the SDK
# image (sb2 runs the aarch64 binary); not part of the RPM.
TEMPLATE = app
TARGET = tst_app
QT = core qml network multimedia testlib
CONFIG += testcase c++11
INCLUDEPATH += ../src
SOURCES += tst_main.cpp tst_models.cpp tst_rpcclient.cpp tst_language.cpp tst_rpclistmodel.cpp tst_voicerecorder.cpp \
    ../src/conversationmodel.cpp ../src/language.cpp ../src/messagemodel.cpp ../src/rpcclient.cpp ../src/rpclistmodel.cpp ../src/voicerecorder.cpp
HEADERS += ../src/conversationmodel.h ../src/language.h ../src/messagemodel.h ../src/rpcclient.h ../src/rpclistmodel.h ../src/voicerecorder.h
