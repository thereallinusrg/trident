// SPDX-License-Identifier: AGPL-3.0-only
// Keeps the backend's key storage password in Sailfish Secrets, behind the device lock (#13).
#pragma once

#include <QObject>

#include <Sailfish/Secrets/secretmanager.h>

class PasswordStore : public QObject
{
    Q_OBJECT
    // Whether a password is saved, as far as the last load, save or forget knows.
    Q_PROPERTY(bool saved READ isSaved NOTIFY savedChanged)

public:
    explicit PasswordStore(QObject *parent = nullptr);

    bool isSaved() const;

    // Emits `loaded` with the saved password, or "" if there is none or Secrets fails. Reads without a prompt first;
    // if Secrets is locked (after a boot) emits `confirmationNeeded` and reads again with the system's prompt.
    // `askAgainIfDismissed`: if that prompt goes away unanswered (cancelled, or lipstick restarting), ask once more
    // after 10 s instead of giving up (task 44: a start in the background has no window to retry from).
    Q_INVOKABLE void load(bool askAgainIfDismissed = false);
    Q_INVOKABLE void save(const QString &password);
    Q_INVOKABLE void forget();

signals:
    void savedChanged();
    void loaded(const QString &password);
    // The system is about to ask for the device lock code; the app may say what for.
    void confirmationNeeded();

private:
    void setSaved(bool saved);
    // One read; `interactive`: allow the system's prompt.
    void read(bool interactive, bool askAgainIfDismissed);
    void finish(const QString &password);

    Sailfish::Secrets::SecretManager m_manager;
    bool m_saved;
};
