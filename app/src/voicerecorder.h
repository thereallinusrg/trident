// SPDX-License-Identifier: AGPL-3.0-only
// Records a voice message (#37) from the microphone into a WAV file in <cache>/outbox/, which the backend empties.
// Plain PCM because the phone has no AAC encoder: the backend encodes it to AAC (mediabunny's WebAssembly encoder),
// so it arrives as a voice message. QAudioInput (PulseAudio) needs no GStreamer elements.
#pragma once

#include <QAudioFormat>
#include <QByteArray>
#include <QFile>
#include <QObject>
#include <QScopedPointer>
#include <QString>

class QAudioInput;

class VoiceRecorder : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool recording READ recording NOTIFY recordingChanged)
    // Milliseconds recorded so far.
    Q_PROPERTY(int duration READ duration NOTIFY durationChanged)

public:
    explicit VoiceRecorder(const QString &outboxDir, QObject *parent = nullptr);
    ~VoiceRecorder() override;

    bool recording() const;
    int duration() const;

    // Starts recording; emits failed(message) and returns false if it can't.
    Q_INVOKABLE bool start();
    // Stops and returns the WAV's path, or "" if nothing usable was recorded (under half a second).
    Q_INVOKABLE QString stop();
    // Stops and deletes the recording.
    Q_INVOKABLE void cancel();

    // A 44-byte RIFF/WAVE header for 16-bit PCM.
    static QByteArray wavHeader(int sampleRate, int channels, quint32 dataBytes);
    // The format to record in, from what the device offers: 16-bit signed little-endian PCM, 1 or 2 channels, at a
    // sample rate AAC supports. An invalid format if the device has none.
    static QAudioFormat usableFormat(const QAudioFormat &nearest);

signals:
    void recordingChanged();
    void durationChanged();
    void failed(const QString &message);

private:
    void finish();

    QString m_outboxDir;
    QScopedPointer<QAudioInput> m_input;
    QFile m_file;
    QAudioFormat m_format;
    int m_duration = 0;
};
