// SPDX-License-Identifier: AGPL-3.0-only
#include "backendprocess.h"

#include <QDir>
#include <QtDebug>

namespace {

const int StopTimeout = 5000;
// Restart after 1 s, doubling up to 60 s while it keeps failing quickly.
const int FirstRestartDelay = 1000;
const int MaxRestartDelay = 60000;
// A run this long counts as working: the next failure starts the backoff over.
const qint64 GoodRunMs = 60000;
// Quick failures in a row before the app shows the error.
const int FailuresShown = 3;
// V8 sizes its heaps for the phone's 12 GB (a limit of 2.3 GB each) and so collects late: the backend held 1.07 GB
// resident after 5 h, while each of its two heaps, the bridge's and the worker's, used 70-95 MB after a start
// (#123, debug.memory). The flag is process-wide, so it caps both.
const char MaxOldSpaceFlag[] = "--max-old-space-size=320";
// With the cap, resident memory still grew ~60 MB/h in background mode, about half of it committed young-generation
// and heap pages V8 kept after GC, half outside V8's heaps (#123). A smaller young generation (default up to 3 x 16 MB
// semi-spaces per isolate) commits less.
const char MaxSemiSpaceFlag[] = "--max-semi-space-size=8";
// glibc gives each thread its own malloc arena; native memory left free in the arenas of Node's many threads (two
// isolates, libuv's pool, V8's GC helpers) isn't returned to the system (#123).
const char MallocArenaMax[] = "2";

} // namespace

BackendProcess::BackendProcess(const QString &shareDir, const QString &profileDir, const QString &socketPath,
                               const QString &cacheDir, QObject *parent)
    : QObject(parent)
    , m_quickFailures(0)
    , m_stopping(false)
{
    const QDir share(shareDir);
    m_process.setProgram(share.filePath(QStringLiteral("node/bin/node")));
    m_process.setArguments(QStringList() << QString::fromLatin1(MaxOldSpaceFlag)
                                         << QString::fromLatin1(MaxSemiSpaceFlag)
                                         << share.filePath(QStringLiteral("backend/index.cjs")) << profileDir
                                         << socketPath << cacheDir);
    // Backend logs go wherever the app's go. Stdin stays a pipe from us (ManagedInputChannel): when the app ends,
    // however it ends, the backend sees it close and exits.
    m_process.setProcessChannelMode(QProcess::ForwardedChannels);
    // Nothing from the environment may change how Node trusts servers or what it loads (#54).
    QProcessEnvironment environment = QProcessEnvironment::systemEnvironment();
    environment.remove(QStringLiteral("NODE_OPTIONS"));
    environment.remove(QStringLiteral("NODE_EXTRA_CA_CERTS"));
    environment.remove(QStringLiteral("NODE_TLS_REJECT_UNAUTHORIZED"));
    environment.insert(QStringLiteral("MALLOC_ARENA_MAX"), QString::fromLatin1(MallocArenaMax));
    m_process.setProcessEnvironment(environment);
    m_restartTimer.setSingleShot(true);
    connect(&m_restartTimer, &QTimer::timeout, this, &BackendProcess::start);
    // Qt 5.6 has no QOverload; `finished` is overloaded.
    connect(&m_process, static_cast<void (QProcess::*)(int, QProcess::ExitStatus)>(&QProcess::finished), this,
            [this](int exitCode, QProcess::ExitStatus exitStatus) {
                onStopped(exitStatus == QProcess::CrashExit ? tr("The backend crashed.")
                                                            : tr("The backend exited with code %1.").arg(exitCode));
            });
    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        // No `finished` follows a failed start.
        if (error == QProcess::FailedToStart) {
            onStopped(tr("The backend could not be started: %1").arg(m_process.errorString()));
        }
    });
}

BackendProcess::~BackendProcess()
{
    m_stopping = true;
    m_restartTimer.stop();
    if (m_process.state() != QProcess::NotRunning) {
        m_process.terminate();
        if (!m_process.waitForFinished(StopTimeout)) {
            m_process.kill();
            m_process.waitForFinished();
        }
    }
}

void BackendProcess::start()
{
    if (m_process.state() == QProcess::NotRunning) {
        m_runTime.start();
        m_process.start();
    }
}

bool BackendProcess::isFailed() const
{
    return m_quickFailures >= FailuresShown;
}

QString BackendProcess::lastError() const
{
    return m_lastError;
}

void BackendProcess::retry()
{
    m_restartTimer.stop();
    const bool wasFailed = isFailed();
    m_quickFailures = 0;
    if (wasFailed) {
        emit failedChanged();
    }
    start();
}

void BackendProcess::onStopped(const QString &error)
{
    if (m_stopping) {
        return;
    }
    const bool wasFailed = isFailed();
    m_quickFailures = m_runTime.isValid() && m_runTime.elapsed() >= GoodRunMs ? 1 : m_quickFailures + 1;
    m_lastError = error;
    const int delay = qMin(MaxRestartDelay, FirstRestartDelay << qMin(m_quickFailures - 1, 6));
    qWarning() << "BackendProcess:" << error << "- restarting in" << delay << "ms";
    m_restartTimer.start(delay);
    if (isFailed() || wasFailed) {
        emit failedChanged();
    }
}
