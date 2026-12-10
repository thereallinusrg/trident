// SPDX-License-Identifier: AGPL-3.0-only
#include "passwordstore.h"

#include <QTimer>
#include <QtDebug>

#include <functional>

#include <Sailfish/Secrets/deletesecretrequest.h>
#include <Sailfish/Secrets/result.h>
#include <Sailfish/Secrets/secret.h>
#include <Sailfish/Secrets/storedsecretrequest.h>
#include <Sailfish/Secrets/storesecretrequest.h>

using namespace Sailfish::Secrets;

namespace {

// A standalone secret, readable only by this app. After a boot, Secrets keeps it locked until the device lock code
// is entered once in the system's prompt (Sailfish 5.2); `load` allows that prompt, the other requests don't.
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

void PasswordStore::load(bool askAgainIfDismissed)
{
    read(false, askAgainIfDismissed);
}

void PasswordStore::read(bool interactive, bool askAgainIfDismissed)
{
    StoredSecretRequest *request = new StoredSecretRequest(this);
    request->setManager(&m_manager);
    request->setIdentifier(passwordId());
    request->setUserInteractionMode(interactive ? SecretManager::SystemInteraction : SecretManager::PreventInteraction);
    run(request, [this, request, interactive, askAgainIfDismissed](const Result &result) {
        if (result.code() == Result::Succeeded) {
            qInfo() << "Saved password found";
            finish(QString::fromUtf8(request->secret().data()));
            return;
        }
        if (isMissing(result)) {
            qInfo() << "No saved password";
            finish(QString());
            return;
        }
        if (!interactive) {
            // Locked after a boot (Threesea's codes for the same state, its ADR 0010): the prompt comes next, so say
            // what it is for. Any other error: try with the prompt anyway, as before task 44.
            const bool locked = result.errorCode() == Result::CollectionIsLockedError
                                || result.errorCode() == Result::OperationRequiresUserInteraction;
            qInfo() << "Reading the saved password needs the system's prompt:" << result.errorCode()
                    << result.errorMessage();
            if (locked) {
                emit confirmationNeeded();
            }
            read(true, askAgainIfDismissed);
            return;
        }
        if (result.errorCode() == Result::InteractionViewUserCanceledError && askAgainIfDismissed) {
            qWarning() << "The prompt for the saved password went away, asking once more in 10 s";
            QTimer::singleShot(10000, this, [this]() { read(true, false); });
            return;
        }
        qWarning() << "Loading the saved password failed:" << result.errorCode() << result.errorMessage();
        finish(QString());
    });
}

void PasswordStore::finish(const QString &password)
{
    setSaved(!password.isEmpty());
    emit loaded(password);
}

void PasswordStore::save(const QString &password)
{
    // A standalone secret can't be overwritten, so delete the old one first.
    DeleteSecretRequest *remove = new DeleteSecretRequest(this);
    remove->setManager(&m_manager);
    remove->setIdentifier(passwordId());
    remove->setUserInteractionMode(SecretManager::PreventInteraction);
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
        store->setUserInteractionMode(SecretManager::PreventInteraction);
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
    request->setUserInteractionMode(SecretManager::PreventInteraction);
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
