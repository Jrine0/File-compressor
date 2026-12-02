# Plan: Move compression into the browser

**Status:** Planned, not started (written 2026-12-02)
**Goal:** Compress files of any size for free, with files never leaving the user's device.

## The problem

The app compresses on the server (`app/api/compress/route.ts`). On Vercel's free Hobby plan:

| Limit | Value (approx.) | Effect |
|---|---|---|
| Request body | 4.5 MB | Uploads above this are rejected before reaching the app |
| Response body | 4.5 MB | Large results can't be sent back |
| Function run time | ~60–300 s | Long videos time out |
| `/tmp` disk / memory | ~500 MB / 2 GB | Large videos fail |

Most files worth compressing are bigger than 4.5 MB, so this rules out the app's main use case.

## Options considered

| Option | Verdict |
|---|---|
| Show a "max 4.5 MB" message | Easy, but useless for real files |
| Upload to storage (Supabase / Vercel Blob / Cloudflare R2), compress in a function | **Rejected.** Fixes the upload limit only; the function still hits time, disk and memory limits. Supabase free tier also caps files at 50 MB. |
| Paid server (VPS/container + ffmpeg) with R2 storage | Works for anything, but not free. Revisit only if a paid tier is wanted. |
| **Compress in the browser** | **Chosen.** No size limit apart from the device, no server cost, files stay on the device. |

> The free-tier numbers above are from memory. Check current provider pricing pages before relying on them.

## Approach

All compression runs client-side. Vercel only serves a static page.

| File type | Library | Notes |
|---|---|---|
| Video / audio | [Mediabunny](https://mediabunny.dev) (uses WebCodecs) | Uses the device's hardware encoder, so it's fast. MP4 (H.264/AAC) and WebM (VP9/Opus). Mirror the current CRF/bitrate settings for the quality and max modes. |
| Images (JPEG, PNG, WebP, AVIF) | [jSquash](https://github.com/jamsinclair/jSquash) (WASM MozJPEG, OxiPNG, WebP, AVIF) | Same encoders as the server path. Keep EXIF orientation handling. GIF needs a separate solution (or leave GIFs unchanged). |
| Text / everything else | [fflate](https://github.com/101arrowz/fflate) → `.zip` | Streams via `File.stream()`, so large files don't need to fit in memory. A `.zip` opens with a double-click on every OS. |

### Keep from the current server version
- Never return a file bigger than the input; return the original and say so.
- Quality / Max modes.
- Result panel (before → after, % saved), history, error messages.

### Fallback
- Detect WebCodecs support (`'VideoEncoder' in window`). If it's missing, use the existing `/api/compress` route for files **under 4 MB**, and show a clear message otherwise.
- Browser support needed for WebCodecs: Chrome/Edge 94+, Safari 16.4+, Firefox 130+.

## Steps

1. Install `mediabunny`, `@jsquash/*`, `fflate`. Check bundle size; lazy-load each encoder only when that file type is picked.
2. Create `lib/compress/` with one module per type (`video.ts`, `image.ts`, `archive.ts`) behind a single `compressFile(file, mode, onProgress)` function.
3. Run the heavy work in a **Web Worker** so the page doesn't freeze. Add a progress bar (Mediabunny reports progress).
4. Add a Cancel button (abort the conversion).
5. Switch `app/page.tsx` from `fetch('/api/compress')` to `compressFile()`; keep the server route only as the fallback.
6. Update the page copy: "Your files never leave your device."
7. Remove or trim server-only dependencies if the fallback is dropped (`ffmpeg-static`, `sharp`, the `outputFileTracingIncludes` in `next.config.ts`).

## Open decisions

- [ ] Text/other output: `.zip` (opens everywhere, ~5–15% less compression) vs `.zst` / `.br` (smaller, needs 7-Zip). **Leaning `.zip`.**
- [ ] Keep the server fallback for old browsers, or drop it entirely (fully static site)?
- [ ] GIF handling in the browser: find an encoder, or pass GIFs through unchanged?

## Testing checklist

- [ ] Chrome, Edge, Firefox, Safari (desktop) + Android Chrome + iOS Safari
- [ ] Video: 1 GB+ MP4, a WebM, a phone-recorded MOV (HEVC), an MP3/M4A
- [ ] Images: large phone JPEG with EXIF rotation, transparent PNG, WebP, AVIF
- [ ] 2 GB+ generic file (check memory stays flat while streaming to zip)
- [ ] Output is never larger than input
- [ ] Page stays responsive while a large video compresses; Cancel works

## Estimate

About 3–5 hours of implementation with Claude, plus real-device testing. Video is the biggest part.
