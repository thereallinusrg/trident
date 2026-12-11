// SPDX-License-Identifier: AGPL-3.0-only
// Runs every test class of app/tests; the exit code counts the failures.
#include <QCoreApplication>

int runModelTests(int argc, char **argv);
int runRpcClientTests(int argc, char **argv);
int runLanguageTests(int argc, char **argv);
int runRpcListModelTests(int argc, char **argv);
int runVoiceRecorderTests(int argc, char **argv);
int runMediaPreparerTests(int argc, char **argv);

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    return runModelTests(argc, argv) + runRpcClientTests(argc, argv) + runLanguageTests(argc, argv)
           + runRpcListModelTests(argc, argv) + runVoiceRecorderTests(argc, argv)
           + runMediaPreparerTests(argc, argv);
}
