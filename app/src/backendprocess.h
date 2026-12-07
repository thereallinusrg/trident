// SPDX-License-Identifier: AGPL-3.0-only
// Runs trident-backend (the bundled Node + backend/index.cjs) as a child process. It lives in the app's Sailjail
// sandbox: sailjail only launches a .desktop file's exact Exec line, so a separate service could not share it.
#pragma once

#include <QObject>
#include <QProcess>
#include <QTimer>

class BackendProcess : public QObject
{
    Q_OBJECT

public:
    BackendProcess(const QString &shareDir, const QString &profileDir, const QString &socketPath,
                   const QString &cacheDir, QObject *parent = nullptr);
    ~BackendProcess() override;

    void start();

private:
    void onFinished(int exitCode, QProcess::ExitStatus exitStatus);

    QProcess m_process;
    QTimer m_restartTimer;
    bool m_stopping;
};
