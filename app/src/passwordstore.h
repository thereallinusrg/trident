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

    // Emits `loaded` with the saved password, or "" if there is none or Secrets fails.
    Q_INVOKABLE void load();
    Q_INVOKABLE void save(const QString &password);
    Q_INVOKABLE void forget();

signals:
    void savedChanged();
    void loaded(const QString &password);

private:
    void setSaved(bool saved);

    Sailfish::Secrets::SecretManager m_manager;
    bool m_saved;
};
