// SPDX-License-Identifier: AGPL-3.0-only
// MediaPreparer::videoTrackSize against hand-built MP4 boxes (#137); capturePath for the camera page.
#include "mediapreparer.h"

#include <QTemporaryDir>
#include <QtEndian>
#include <QtTest>

namespace {

QByteArray box(const char *type, const QByteArray &body)
{
    QByteArray size(4, 0);
    qToBigEndian<quint32>(quint32(8 + body.size()), reinterpret_cast<uchar *>(size.data()));
    return size + QByteArray(type, 4) + body;
}

// A version-0 tkhd body (84 bytes) whose last fields are width and height in 16.16 fixed point.
QByteArray tkhd(int width, int height)
{
    QByteArray body(84, 0);
    qToBigEndian<quint32>(quint32(width) << 16, reinterpret_cast<uchar *>(body.data()) + 76);
    qToBigEndian<quint32>(quint32(height) << 16, reinterpret_cast<uchar *>(body.data()) + 80);
    return box("tkhd", body);
}

} // namespace

class MediaPreparerTest : public QObject
{
    Q_OBJECT

private:
    QString write(const QByteArray &bytes)
    {
        const QString path = m_dir.path() + QStringLiteral("/video%1.mp4").arg(m_count++);
        QFile file(path);
        file.open(QIODevice::WriteOnly);
        file.write(bytes);
        return path;
    }

    QTemporaryDir m_dir;
    int m_count = 0;

private slots:
    void sizeFromTheVideoTrack()
    {
        // Audio track first (0×0), then the video track; moov after mdat, as cameras write it.
        const QByteArray moov = box("moov", box("mvhd", QByteArray(100, 0)) + box("trak", tkhd(0, 0))
                                                + box("trak", tkhd(1280, 720)));
        const QString path = write(box("ftyp", "isom") + box("mdat", QByteArray(1000, 'x')) + moov);
        QCOMPARE(MediaPreparer::videoTrackSize(path), QSize(1280, 720));
    }

    void noSizeWithoutAVideoTrack()
    {
        QVERIFY(!MediaPreparer::videoTrackSize(write(box("ftyp", "isom") + box("moov", box("trak", tkhd(0, 0)))))
                     .isValid());
        QVERIFY(!MediaPreparer::videoTrackSize(write("not an mp4 at all")).isValid());
        // A box claiming more bytes than the file has.
        QByteArray broken = box("moov", box("trak", tkhd(640, 480)));
        broken[3] = char(0xff);
        QVERIFY(!MediaPreparer::videoTrackSize(write(broken)).isValid());
        QVERIFY(!MediaPreparer::videoTrackSize(m_dir.path() + QStringLiteral("/missing.mp4")).isValid());
    }

    void capturePathMakesTheOutboxAndANewName()
    {
        const QString outbox = m_dir.path() + QStringLiteral("/outbox");
        const MediaPreparer preparer(outbox);
        const QString first = preparer.capturePath(QStringLiteral("IMG"), QStringLiteral("jpg"));
        QVERIFY(QFileInfo(outbox).isDir());
        QCOMPARE(QFileInfo(outbox).permissions() & (QFileDevice::ReadGroup | QFileDevice::ReadOther), QFileDevice::Permissions());
        QCOMPARE(QFileInfo(first).path(), outbox);
        QVERIFY(QFileInfo(first).fileName().startsWith(QStringLiteral("IMG_")));
        QVERIFY(first.endsWith(QStringLiteral(".jpg")));
        // Another capture in the same second doesn't overwrite the first.
        QFile file(first);
        QVERIFY(file.open(QIODevice::WriteOnly));
        file.close();
        const QString second = preparer.capturePath(QStringLiteral("IMG"), QStringLiteral("jpg"));
        QVERIFY(second != first);
        QVERIFY(!QFileInfo::exists(second));
    }
};

int runMediaPreparerTests(int argc, char **argv)
{
    MediaPreparerTest test;
    return QTest::qExec(&test, argc, argv);
}

#include "tst_mediapreparer.moc"
