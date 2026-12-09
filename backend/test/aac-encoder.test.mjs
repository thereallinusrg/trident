// SPDX-License-Identifier: AGPL-3.0-only
// The AAC encoder registered in the backend worker (src/host/aac-encoder.ts, #37) with the mediabunny version
// upstream converts with, in plain Node: a WAV recording becomes AAC in MP4, as upstream's transcodeAudioToMp4Aac
// does it.
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {registerAacEncoder} from '@mediabunny/aac-encoder';
import {ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output} from 'mediabunny';

import {BlobWorker} from '../src/host/blob-worker.ts';

registerAacEncoder();

function wav(sampleRate, seconds) {
    const frames = sampleRate * seconds;
    const data = Buffer.alloc(frames * 2);
    for (let i = 0; i < frames; i++) {
        data.writeInt16LE(Math.round(Math.sin((i / sampleRate) * 2 * Math.PI * 440) * 12000), i * 2);
    }
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + data.length, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(data.length, 40);
    return Buffer.concat([header, data]);
}

async function convert() {
    const input = new Input({formats: ALL_FORMATS, source: new BlobSource(new Blob([wav(44100, 2)]))});
    const output = new Output({format: new Mp4OutputFormat(), target: new BufferTarget()});
    const conversion = await Conversion.init({input, output, audio: {codec: 'aac'}});
    assert.equal(conversion.isValid, true);
    assert.deepEqual(conversion.discardedTracks, []);
    await conversion.execute();
    assert.equal(await input.computeDuration(), 2);

    const result = new Input({formats: ALL_FORMATS, source: new BlobSource(new Blob([output.target.buffer]))});
    const track = await result.getPrimaryAudioTrack();
    assert.equal(track.codec, 'aac');
    assert.equal(track.sampleRate, 44100);
    assert.ok(Math.abs((await result.computeDuration()) - 2) < 0.1);
}

test('a 44.1 kHz WAV becomes AAC in MP4', convert);

test('in the backend worker, where `Worker` is defined, the encoder runs in a BlobWorker', async () => {
    globalThis.Worker = BlobWorker;
    try {
        await convert();
    } finally {
        delete globalThis.Worker;
    }
});
