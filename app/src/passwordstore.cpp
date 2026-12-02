// SPDX-License-Identifier: AGPL-3.0-only
#include "passwordstore.h"

#include <QtDebug>

#include <functional>

#include <Sailfish/Secrets/deletesecretrequest.h>
#include <Sailfish/Secrets/result.h>
#include <Sailfish/Secrets/secret.h>
#include <Sailfish/Secrets/storedsecretrequest.h>
#include <Sailfish/Secrets/storesecretrequest.h>

using namespace Sailfish::Secrets;

namespace {

// A standalone secret, readable only by this app once the phone has been unlocked after boot.
Secret::Identifier passwordId()
{
    return Secret::Identifier(QStringLiteral("password"), QString(), SecretManager::DefaultStoragePluginName);
}

// Runs `request` and calls `done` with its result once it finished. The request deletes itself.
void run(Request *request, const std::function<void(const Result &)> &done)
{
    QObject::connect(request, &Request::statusChanged, request, [request, done]() {
        if (request->status() == Request::Finished) {
            done(request->result());
            request->deleteLater();
        }
    });
    request->startRequest();
}

// The daemon reports a secret that doesn't exist as InvalidSecretError.
bool isMissing(const Result &result)
{
    return result.errorCode() == Result::InvalidSecretError;
}

} // namespace

PasswordStore::PasswordStore(QObject *parent)
    : QObject(parent), m_saved(false)
{
}

bool PasswordStore::isSaved() const
{
    return m_saved;
}

void PasswordStore::load(const QJSValue &callback)
{
    StoredSecretRequest *request = new StoredSecretRequest(this);
    request->setManager(&m_manager);
    request->setIdentifier(passwordId());
    request->setUserInteractionMode(SecretManager::SystemInteraction);
    run(request, [this, request, callback](const Result &result) {
        QString password;
        if (result.code() == Result::Succeeded) {
            password = QString::fromUtf8(request->secret().data());
        } else if (!isMissing(result)) {
            qWarning() << "Loading the saved password failed:" << result.errorMessage();
        }
        setSaved(!password.isEmpty());
        QJSValue(callback).call(QJSValueList() << password);
    });
}

void PasswordStore::save(const QString &password)
{
    // A standalone secret can't be overwritten, so delete the old one first.
    DeleteSecretRequest *remove = new DeleteSecretRequest(this);
    remove->setManager(&m_manager);
    remove->setIdentifier(passwordId());
    remove->setUserInteractionMode(SecretManager::SystemInteraction);
    run(remove, [this, password](const Result &) {
        Secret secret(passwordId());
        secret.setType(Secret::TypeBlob);
        secret.setData(password.toUtf8());

        StoreSecretRequest *store = new StoreSecretRequest(this);
        store->setManager(&m_manager);
        store->setSecretStorageType(StoreSecretRequest::StandaloneDeviceLockSecret);
        store->setDeviceLockUnlockSemantic(SecretManager::DeviceLockKeepUnlocked);
        store->setAccessControlMode(SecretManager::OwnerOnlyMode);
        store->setEncryptionPluginName(SecretManager::DefaultEncryptionPluginName);
        store->setUserInteractionMode(SecretManager::SystemInteraction);
        store->setSecret(secret);
        run(store, [this](const Result &result) {
            if (result.code() == Result::Succeeded) {
                qInfo() << "Password saved";
            } else {
                qWarning() << "Saving the password failed:" << result.errorMessage();
            }
            setSaved(result.code() == Result::Succeeded);
        });
    });
}

void PasswordStore::forget()
{
    DeleteSecretRequest *request = new DeleteSecretRequest(this);
    request->setManager(&m_manager);
    request->setIdentifier(passwordId());
    request->setUserInteractionMode(SecretManager::SystemInteraction);
    run(request, [this](const Result &result) {
        if (result.code() == Result::Succeeded || isMissing(result)) {
            setSaved(false);
        } else {
            qWarning() << "Forgetting the saved password failed:" << result.errorMessage();
        }
    });
}

void PasswordStore::setSaved(bool saved)
{
    if (saved != m_saved) {
        m_saved = saved;
        emit savedChanged();
    }
}
