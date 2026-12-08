// SPDX-License-Identifier: AGPL-3.0-only
// The app's language: the phone's, or the one chosen in Settings, applied at the next start (#71 follow-up).
#pragma once

#include <QLocale>
#include <QObject>
#include <QSettings>
#include <QStringList>
#include <QTranslator>

class QCoreApplication;

// The source text, with English plurals for "(s)" strings. Installed below the chosen translations, so English is
// what shows where they have no text, and choosing English wins over the phone's language.
class SourceTranslator : public QTranslator
{
public:
    using QTranslator::QTranslator;
    bool isEmpty() const override;
    QString translate(const char *context, const char *sourceText, const char *disambiguation = nullptr,
                      int n = -1) const override;
};

class Language : public QObject
{
    Q_OBJECT
    // "" (the phone's language), "en", "de" or "gsw" (Swiss German).
    Q_PROPERTY(QString language READ language WRITE setLanguage NOTIFY languageChanged)
    // The choice differs from what this run loaded; the app says it applies after a restart.
    Q_PROPERTY(bool restartNeeded READ restartNeeded NOTIFY languageChanged)

public:
    explicit Language(const QString &settingsFile, QObject *parent = nullptr);

    // The translations to load, lowest priority first; empty for English. Swiss German falls back to German.
    static QStringList chain(const QString &language, const QLocale &system);

    // Installs the translations for the saved choice from `dir` (harbour-trident-<code>.qm).
    void install(QCoreApplication *app, const QString &dir);

    QString language() const;
    void setLanguage(const QString &language);
    bool restartNeeded() const;

signals:
    void languageChanged();

private:
    QSettings m_settings;
    QString m_loaded;
};
