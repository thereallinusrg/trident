# 0008 — Voice messages: WAV in the app, AAC in the backend's WebAssembly encoder

## Context

Threema voice messages are AAC in MP4. Upstream encodes them with WebCodecs, which plain Node lacks, and doesn't send
voice messages on Linux either. The Jolla has no AAC encoder that the app can use (checked by the user, #37;
`droidaenc`, #124, see Evidence).

## Decision

The app records WAV with `QAudioInput` (`VoiceRecorder`); the backend turns it into AAC in MP4 with
`@mediabunny/aac-encoder` (FFmpeg's AAC encoder as WebAssembly, MPL-2.0) through upstream's
`transcodeAudioToMp4Aac`, and sends a voice message.

## Evidence

- **On the host (#37):** `@mediabunny/aac-encoder` 1.35.1 works with upstream's mediabunny 1.34.4 in plain Node: a 16-bit
  PCM WAV becomes AAC in MP4. It starts its own worker from a `blob:` URL when `Worker` is defined, which the backend
  worker's shim supports (`host/blob-worker.ts`). Decoding other audio (MP3, Opus, …) still needs WebCodecs; those go
  as files.
- **`droidaenc` is no alternative (#124, Jolla, 2026-12-11):** gst-droid has it (raw PCM in, AAC out) and `isomp4`
  is installed, but 3.5 s of a test tone came out as 0.42 s of AAC in MP4, and with a live source the pipeline hung.
  No `gst-launch-1.0` on the phone; tested with Python GStreamer bindings outside the sandbox.
- **On the Jolla (alpha.11, 2026-12-09):** a recording from Trident arrives on Android Threema as a voice message.

## Consequences

The encoder adds a WebAssembly build of FFmpeg (LGPL-2.1-or-later) to the backend bundle, with its license in the RPM.
