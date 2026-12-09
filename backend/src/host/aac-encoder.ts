// SPDX-License-Identifier: AGPL-3.0-only
// Gives upstream's mediabunny an AAC encoder (#37). Desktop encodes with WebCodecs, which plain Node lacks, so
// `transcodeAudioToMp4Aac` failed and audio went out as a file. With mediabunny's WebAssembly encoder (FFmpeg's AAC
// encoder, in its own worker thread) a recording (WAV) becomes an M4A voice message, as from Desktop. Audio it can't
// decode (MP3, Opus, …: decoders need WebCodecs too) still goes as a file, upstream's fallback.
import {registerAacEncoder} from '@mediabunny/aac-encoder';

registerAacEncoder();
