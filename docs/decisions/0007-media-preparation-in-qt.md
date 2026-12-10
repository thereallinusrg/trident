# 0007 — Media preparation in Qt, in the app

## Context

Upstream prepares media with DOM APIs in its frontend (`common/dom/ui/media.ts`, `app/ui/modal/media-message/`):
scaling images, thumbnails, video frames on a canvas. Plain Node has no DOM.

## Decision

The app prepares media in Qt (`MediaPreparer`, on the thread pool) and hands finished files to `messages.sendFiles`:
JPEG and PNG images upright and at most 2000 px at quality 0.85, GIF and WebP untouched, a thumbnail of at most 512 px.
Video and audio repackaging stays in the backend, in upstream's mediabunny code.

## Evidence

- **Images (Jolla Phone, 5.2.0.22, #46):** `QImageReader::setAutoTransform` turns camera photos upright; re-encoding
  with `QImageWriter` (≤2000 px q85, thumbnail ≤512 px q80) drops EXIF; the device has Qt image plugins for GIF, JPEG,
  WebP, TIFF, SVG and ICO, but none for AVIF or HEIC (those go as files).
- **Picking files:** `Sailfish.Pickers` `MultiContentPickerDialog` lists files in the sandbox with `MediaIndexing`
  (plus `Pictures`, `Videos`, `Music`, `Documents`, `Downloads`).
- **Videos (#38, on the host):** in plain Node, upstream's `Conversion` (avc/aac, trimmed to the first timestamp)
  copies the tracks of an H.264/AAC MP4 without re-encoding; the rotation (display matrix) is kept. HEVC is dropped
  (`undecodable_source_codec`), so upstream sends a file. Not yet checked: a real Jolla camera video.

## Consequences

- Upstream's `sendMessage` runs under Node with only the bytes.
- A video's thumbnail needs a frame, which Node can't decode (#131, PLAN task 24's video half).
