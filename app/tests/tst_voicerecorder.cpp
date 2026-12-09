// SPDX-License-Identifier: AGPL-3.0-only
// VoiceRecorder (#37): the WAV header it writes and the recording formats it accepts. Recording itself needs a
// microphone; that is tested on the phone.
#include <QtEndian>
#include <QtTest>

#include "voicerecorder.h"

class TestVoiceRecorder : public QObject
{
    Q_OBJECT

private:
    static quint32 at32(const QByteArray &bytes, int offset)
    {
        return qFromLittleEndian<quint32>(reinterpret_cast<const uchar *>(bytes.constData() + offset));
    }
    static quint16 at16(const QByteArray &bytes, int offset)
    {
        return qFromLittleEndian<quint16>(reinterpret_cast<const uchar *>(bytes.constData() + offset));
    }

    static QAudioFormat format(int rate, int channels, int bits, QAudioFormat::SampleType type)
    {
        QAudioFormat f;
        f.setSampleRate(rate);
        f.setChannelCount(channels);
        f.setSampleSize(bits);
        f.setSampleType(type);
        f.setByteOrder(QAudioFormat::LittleEndian);
        f.setCodec(QStringLiteral("audio/pcm"));
        return f;
    }

private slots:
    void wavHeader()
    {
        const QByteArray header = VoiceRecorder::wavHeader(44100, 1, 88200);
        QCOMPARE(header.size(), 44);
        QCOMPARE(header.mid(0, 4), QByteArray("RIFF"));
        QCOMPARE(at32(header, 4), quint32(36 + 88200));
        QCOMPARE(header.mid(8, 8), QByteArray("WAVEfmt "));
        QCOMPARE(at32(header, 16), quint32(16));
        QCOMPARE(at16(header, 20), quint16(1));
        QCOMPARE(at16(header, 22), quint16(1));
        QCOMPARE(at32(header, 24), quint32(44100));
        QCOMPARE(at32(header, 28), quint32(88200));
        QCOMPARE(at16(header, 32), quint16(2));
        QCOMPARE(at16(header, 34), quint16(16));
        QCOMPARE(header.mid(36, 4), QByteArray("data"));
        QCOMPARE(at32(header, 40), quint32(88200));

        const QByteArray stereo = VoiceRecorder::wavHeader(48000, 2, 0);
        QCOMPARE(at32(stereo, 28), quint32(192000));
        QCOMPARE(at16(stereo, 32), quint16(4));
    }

    void usableFormat()
    {
        QVERIFY(VoiceRecorder::usableFormat(format(44100, 1, 16, QAudioFormat::SignedInt)).isValid());
        QVERIFY(VoiceRecorder::usableFormat(format(48000, 2, 16, QAudioFormat::SignedInt)).isValid());
        // Not a sample rate AAC has, not 16-bit signed, too many channels.
        QVERIFY(!VoiceRecorder::usableFormat(format(44000, 1, 16, QAudioFormat::SignedInt)).isValid());
        QVERIFY(!VoiceRecorder::usableFormat(format(44100, 1, 32, QAudioFormat::Float)).isValid());
        QVERIFY(!VoiceRecorder::usableFormat(format(44100, 1, 8, QAudioFormat::UnSignedInt)).isValid());
        QVERIFY(!VoiceRecorder::usableFormat(format(44100, 6, 16, QAudioFormat::SignedInt)).isValid());
    }
};

int runVoiceRecorderTests(int argc, char **argv)
{
    TestVoiceRecorder test;
    return QTest::qExec(&test, argc, argv);
}

#include "tst_voicerecorder.moc"
