// SPDX-License-Identifier: AGPL-3.0-only
#include "backendprocess.h"

#include <QDir>
#include <QtDebug>

namespace {

const int RestartDelay = 5000;
const int StopTimeout = 5000;

} // namespace

BackendProcess::BackendProcess(const QString &shareDir, const QString &profileDir, const QString &socketPath,
                               const QString &cacheDir, QObject *parent)
    : QObject(parent)
    , m_stopping(false)
{
    const QDir share(shareDir);
    m_process.setProgram(share.filePath(QStringLiteral("node/bin/node")));
    m_process.setArguments(QStringList() << share.filePath(QStringLiteral("backend/index.cjs")) << profileDir
                                         << socketPath << cacheDir);
    // Backend logs go wherever the app's go.
    m_process.setProcessChannelMode(QProcess::ForwardedChannels);
    m_restartTimer.setSingleShot(true);
    m_restartTimer.setInterval(RestartDelay);
    connect(&m_restartTimer, &QTimer::timeout, this, &BackendProcess::start);
    // Qt 5.6 has no QOverload; `finished` is overloaded.
    connect(&m_process, static_cast<void (QProcess::*)(int, QProcess::ExitStatus)>(&QProcess::finished), this,
            &BackendProcess::onFinished);
    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart) {
            qWarning() << "BackendProcess: failed to start" << m_process.program() << m_process.errorString();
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
        m_process.start();
    }
}

void BackendProcess::onFinished(int exitCode, QProcess::ExitStatus exitStatus)
{
    if (m_stopping) {
        return;
    }
    qWarning() << "BackendProcess: backend exited" << exitStatus << exitCode << "- restarting in" << RestartDelay
               << "ms";
    m_restartTimer.start();
}
