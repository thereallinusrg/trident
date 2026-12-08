// SPDX-License-Identifier: AGPL-3.0-only
// Runs trident-backend (the bundled Node + backend/index.cjs) as a child process. It lives in the app's Sailjail
// sandbox: sailjail only launches a .desktop file's exact Exec line, so a separate service could not share it.
// Restarts it with backoff (#63); its stdin stays open, and the backend exits when it closes (the app is gone).
#pragma once

#include <QElapsedTimer>
#include <QObject>
#include <QProcess>
#include <QTimer>

class BackendProcess : public QObject
{
    Q_OBJECT
    // After a few quick failures in a row: the app shows lastError and offers retry(). Restarts continue meanwhile.
    Q_PROPERTY(bool failed READ isFailed NOTIFY failedChanged)
    Q_PROPERTY(QString lastError READ lastError NOTIFY failedChanged)

public:
    BackendProcess(const QString &shareDir, const QString &profileDir, const QString &socketPath,
                   const QString &cacheDir, QObject *parent = nullptr);
    ~BackendProcess() override;

    void start();
    bool isFailed() const;
    QString lastError() const;

    // Start again now, with the backoff reset.
    Q_INVOKABLE void retry();

signals:
    void failedChanged();

private:
    void onStopped(const QString &error);

    QProcess m_process;
    QTimer m_restartTimer;
    QElapsedTimer m_runTime;
    int m_quickFailures;
    QString m_lastError;
    bool m_stopping;
};
