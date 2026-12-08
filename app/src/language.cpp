// SPDX-License-Identifier: AGPL-3.0-only
#include "language.h"

#include <QCoreApplication>
#include <QtDebug>

namespace {

const char *const Key = "language";

bool known(const QString &language)
{
    return language.isEmpty() || language == QLatin1String("en") || language == QLatin1String("de")
           || language == QLatin1String("gsw");
}

} // namespace

bool SourceTranslator::isEmpty() const
{
    return false;
}

QString SourceTranslator::translate(const char *, const char *sourceText, const char *, int n) const
{
    QString text = QString::fromUtf8(sourceText);
    if (n >= 0) {
        text.replace(QLatin1String("(s)"), n == 1 ? QString() : QStringLiteral("s"));
    }
    return text;
}

Language::Language(const QString &settingsFile, QObject *parent)
    : QObject(parent)
    , m_settings(settingsFile, QSettings::IniFormat)
{
}

QStringList Language::chain(const QString &language, const QLocale &system)
{
    QString code = language;
    if (code.isEmpty()) {
        switch (system.language()) {
        case QLocale::German:
            code = QStringLiteral("de");
            break;
        case QLocale::SwissGerman:
            code = QStringLiteral("gsw");
            break;
        default:
            code = QStringLiteral("en");
            break;
        }
    }
    if (code == QLatin1String("gsw")) {
        return QStringList() << QStringLiteral("de") << QStringLiteral("gsw");
    }
    if (code == QLatin1String("de")) {
        return QStringList() << QStringLiteral("de");
    }
    return QStringList();
}

void Language::install(QCoreApplication *app, const QString &dir)
{
    m_loaded = language();
    // libsailfishapp already installed the phone language's; the ones installed later are asked first.
    app->installTranslator(new SourceTranslator(app));
    for (const QString &code : chain(m_loaded, QLocale::system())) {
        QTranslator *translator = new QTranslator(app);
        if (translator->load(QStringLiteral("harbour-trident-") + code, dir)) {
            app->installTranslator(translator);
        } else {
            qWarning() << "No translation" << code << "in" << dir;
            delete translator;
        }
    }
}

QString Language::language() const
{
    const QString language = m_settings.value(QLatin1String(Key)).toString();
    return known(language) ? language : QString();
}

void Language::setLanguage(const QString &language)
{
    if (!known(language) || language == this->language()) {
        return;
    }
    m_settings.setValue(QLatin1String(Key), language);
    m_settings.sync();
    emit languageChanged();
}

bool Language::restartNeeded() const
{
    return language() != m_loaded;
}
