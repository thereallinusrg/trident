// SPDX-License-Identifier: AGPL-3.0-only
#include "voicerecorder.h"

#include <QAudioDeviceInfo>
#include <QAudioInput>
#include <QDateTime>
#include <QDebug>
#include <QDir>
#include <QtEndian>

namespace {

const int SampleRate = 44100;
const int HeaderBytes = 44;
const int MinimumMs = 500;

// The sample rates mediabunny's AAC encoder accepts (@mediabunny/aac-encoder's AAC_SAMPLE_RATES).
const int AacSampleRates[] = {96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350};

void put16(QByteArray &bytes, int offset, quint16 value)
{
    qToLittleEndian<quint16>(value, reinterpret_cast<uchar *>(bytes.data() + offset));
}

void put32(QByteArray &bytes, int offset, quint32 value)
{
    qToLittleEndian<quint32>(value, reinterpret_cast<uchar *>(bytes.data() + offset));
}

} // namespace

VoiceRecorder::VoiceRecorder(const QString &outboxDir, QObject *parent) : QObject(parent), m_outboxDir(outboxDir) {}

VoiceRecorder::~VoiceRecorder()
{
    cancel();
}

bool VoiceRecorder::recording() const
{
    return !m_input.isNull();
}

int VoiceRecorder::duration() const
{
    return m_duration;
}

QByteArray VoiceRecorder::wavHeader(int sampleRate, int channels, quint32 dataBytes)
{
    QByteArray header(HeaderBytes, '\0');
    const int blockAlign = channels * 2;
    header.replace(0, 4, "RIFF");
    put32(header, 4, 36 + dataBytes);
    header.replace(8, 8, "WAVEfmt ");
    put32(header, 16, 16);
    put16(header, 20, 1); // PCM
    put16(header, 22, quint16(channels));
    put32(header, 24, quint32(sampleRate));
    put32(header, 28, quint32(sampleRate * blockAlign));
    put16(header, 32, quint16(blockAlign));
    put16(header, 34, 16);
    header.replace(36, 4, "data");
    put32(header, 40, dataBytes);
    return header;
}

QAudioFormat VoiceRecorder::usableFormat(const QAudioFormat &nearest)
{
    bool aacRate = false;
    for (int rate : AacSampleRates) {
        aacRate = aacRate || rate == nearest.sampleRate();
    }
    if (!aacRate || nearest.sampleSize() != 16 || nearest.sampleType() != QAudioFormat::SignedInt
        || nearest.byteOrder() != QAudioFormat::LittleEndian || nearest.channelCount() < 1
        || nearest.channelCount() > 2 || nearest.codec() != QLatin1String("audio/pcm")) {
        return QAudioFormat();
    }
    return nearest;
}

bool VoiceRecorder::start()
{
    if (recording()) {
        return false;
    }
    const QAudioDeviceInfo device = QAudioDeviceInfo::defaultInputDevice();
    if (device.isNull()) {
        emit failed(tr("No microphone found"));
        return false;
    }
    QAudioFormat wanted;
    wanted.setSampleRate(SampleRate);
    wanted.setChannelCount(1);
    wanted.setSampleSize(16);
    wanted.setSampleType(QAudioFormat::SignedInt);
    wanted.setByteOrder(QAudioFormat::LittleEndian);
    wanted.setCodec(QStringLiteral("audio/pcm"));
    m_format = usableFormat(device.isFormatSupported(wanted) ? wanted : device.nearestFormat(wanted));
    if (!m_format.isValid()) {
        qWarning() << "VoiceRecorder: no usable format; nearest" << device.nearestFormat(wanted);
        emit failed(tr("The microphone can't record in a usable format"));
        return false;
    }

    if (!QDir().mkpath(m_outboxDir)
        || !QFile::setPermissions(m_outboxDir, QFileDevice::ReadOwner | QFileDevice::WriteOwner
                                                   | QFileDevice::ExeOwner)) {
        emit failed(tr("Can't create %1").arg(m_outboxDir));
        return false;
    }
    const QString name = QStringLiteral("voice-%1.wav")
                             .arg(QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-hhmmss")));
    m_file.setFileName(QDir(m_outboxDir).filePath(name));
    if (!m_file.open(QIODevice::WriteOnly | QIODevice::Truncate)
        || m_file.write(wavHeader(m_format.sampleRate(), m_format.channelCount(), 0)) != HeaderBytes) {
        m_file.close();
        m_file.remove();
        emit failed(tr("Can't write the recording"));
        return false;
    }

    m_input.reset(new QAudioInput(device, m_format));
    m_input->setNotifyInterval(200);
    connect(m_input.data(), &QAudioInput::notify, this, [this]() {
        m_duration = int(m_input->processedUSecs() / 1000);
        emit durationChanged();
    });
    connect(m_input.data(), &QAudioInput::stateChanged, this, [this](QAudio::State state) {
        if (state == QAudio::StoppedState && m_input && m_input->error() != QAudio::NoError) {
            qWarning() << "VoiceRecorder: recording stopped with error" << m_input->error();
            cancel();
            emit failed(tr("Recording failed"));
        }
    });
    m_duration = 0;
    emit durationChanged();
    m_input->start(&m_file);
    emit recordingChanged();
    return true;
}

void VoiceRecorder::finish()
{
    // Disconnect first: stop() emits stateChanged(StoppedState). deleteLater: this may run in its signal.
    QAudioInput *input = m_input.take();
    input->disconnect(this);
    input->stop();
    input->deleteLater();
    emit recordingChanged();
}

QString VoiceRecorder::stop()
{
    if (!recording()) {
        return QString();
    }
    m_duration = int(m_input->processedUSecs() / 1000);
    finish();
    emit durationChanged();
    const qint64 dataBytes = m_file.size() - HeaderBytes;
    if (m_duration < MinimumMs || dataBytes <= 0 || !m_file.seek(0)
        || m_file.write(wavHeader(m_format.sampleRate(), m_format.channelCount(), quint32(dataBytes)))
               != HeaderBytes) {
        m_file.close();
        m_file.remove();
        return QString();
    }
    m_file.close();
    return m_file.fileName();
}

void VoiceRecorder::cancel()
{
    if (!recording()) {
        return;
    }
    finish();
    m_file.close();
    m_file.remove();
    m_duration = 0;
    emit durationChanged();
}
