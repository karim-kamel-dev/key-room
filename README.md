# Key Room · مفتاح

A single page that reads a song and tells you what key it is in, how fast it goes, and
which chords it uses — then plays that part of the song while the chords light up.

Everything runs on the phone. The audio is never uploaded, and the page makes no
network request except loading its own files.

**Status: trial build.** This is one small tool, not a studio. What it does and does not
do is written below instead of hidden.

## What it does

- **Reads one song from the phone.** MP3, M4A/AAC, WAV, OGG, Opus or FLAC — anything
  Android can decode. The file stays in the browser.
- **Names the key** (e.g. `A minor`), with the close alternative when the two relative
  keys split the evidence, so a soft answer is not dressed up as a certain one.
- **Reads the tempo** and the time signature.
- **Writes out the chords in time order** as a row you can tap: tapping a chord jumps
  the player to it.
- **Plays the part it read**, highlighting the chord you are hearing.
- **Transposes the whole chart** up or down by semitones, so you can see the chords in
  the key you actually sing in.
- **Copies the chart as text** — key, tempo, and the chords grouped by bar — to paste
  anywhere.
- Arabic and English interface.

## What it cannot do

- **It reads 45 seconds at a time, not the whole song.** One pass on a phone takes a
  while; 45 seconds is what keeps the wait short. "Another part" moves the window
  forward through the song.
- **Chords are an estimate.** Dense or chromatic music (jazz, classical, heavy mixes)
  gives passing chords that are only roughly right. Clean pop and backing tracks are
  much better.
- **The key is a guess with a confidence, not a fact.** Relative major and minor
  (C major / A minor) are genuinely ambiguous; the page says so when it happens.
- No stem separation, no pitch shifting of the song, no recording, no file export.
- It needs the page open in a browser. It is not an installed app.

## How it works

The page is static: `index.html`, `app.js`, `worker.js`, and the analysis build of
[libsonare](https://github.com/libraz/libsonare) — `analysis.js`, `sonare-analysis.js` and
`sonare-analysis.wasm`, Apache-2.0, about 471 KB gzipped. Audio is decoded once at 22.05 kHz,
a 45-second window is mixed to mono, and the analysis runs in a worker so the page stays
responsive.

- `app.js` — decoding, the window, the chord row, transposition, playback, the chart.
- `worker.js` — runs libsonare's `analyze()` off the main thread.
- `analysis.js`, `sonare-analysis.js`, `sonare-analysis.wasm` — libsonare's analysis entry,
  unmodified, kept at the root so the WASM glue finds its binary next to itself.

## Licence

MIT for this page. libsonare is Apache-2.0; its licence and notice are `LICENSE-libsonare`
and `NOTICE-libsonare`. The interface font is IBM Plex Sans / IBM Plex Sans Arabic (SIL OFL).
