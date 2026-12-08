// SPDX-License-Identifier: AGPL-3.0-only
// Language: which translations load for a choice and phone language, the English fallback's plurals, and the
// saved choice.
#include <QTemporaryDir>
#include <QtTest>

#include "language.h"

class TestLanguage : public QObject
{
    Q_OBJECT

private slots:
    void chainForChoiceAndPhone()
    {
        const QLocale english(QLocale::English, QLocale::UnitedStates);
        const QLocale german(QLocale::German, QLocale::Germany);
        const QLocale swiss(QLocale::German, QLocale::Switzerland);
        QCOMPARE(Language::chain(QString(), english), QStringList());
        QCOMPARE(Language::chain(QString(), german), QStringList() << "de");
        QCOMPARE(Language::chain(QString(), swiss), QStringList() << "de");
        QCOMPARE(Language::chain(QString(), QLocale(QLocale::SwissGerman)), QStringList() << "de" << "gsw");
        // The choice wins over the phone's language.
        QCOMPARE(Language::chain("en", german), QStringList());
        QCOMPARE(Language::chain("de", english), QStringList() << "de");
        QCOMPARE(Language::chain("gsw", english), QStringList() << "de" << "gsw");
    }

    void sourceTranslatorPlurals()
    {
        SourceTranslator translator;
        QVERIFY(!translator.isEmpty());
        QCOMPARE(translator.translate("C", "%n file(s)", nullptr, 1), QStringLiteral("%n file"));
        QCOMPARE(translator.translate("C", "%n file(s)", nullptr, 3), QStringLiteral("%n files"));
        QCOMPARE(translator.translate("C", "Unread message(s)", nullptr, 0), QStringLiteral("Unread messages"));
        QCOMPARE(translator.translate("C", "Choose (s)omething"), QStringLiteral("Choose (s)omething"));
        QCOMPARE(translator.translate("C", "Grüezi"), QStringLiteral("Grüezi"));
    }

    void savedChoice()
    {
        QTemporaryDir dir;
        const QString file = dir.path() + "/trident.conf";
        {
            Language language(file);
            QCOMPARE(language.language(), QString());
            QVERIFY(!language.restartNeeded());
            QSignalSpy changed(&language, &Language::languageChanged);
            language.setLanguage("gsw");
            QCOMPARE(changed.count(), 1);
            QVERIFY(language.restartNeeded());
            language.setLanguage("klingon"); // unknown: ignored
            QCOMPARE(language.language(), QStringLiteral("gsw"));
        }
        Language again(file);
        QCOMPARE(again.language(), QStringLiteral("gsw"));
    }
};

int runLanguageTests(int argc, char **argv)
{
    TestLanguage test;
    return QTest::qExec(&test, argc, argv);
}

#include "tst_language.moc"
