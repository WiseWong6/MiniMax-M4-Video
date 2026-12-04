# Resonance

A one-minute wordless 3D film about the glass mascot: it is born from a flat line of sound, hops across a
terminal made of keycaps, dives through a bioluminescent sea, wakes a forest, surfs a canyon, DJs a
planet-sized record and folds back into the line. No text, no fonts: terminals are drawn as glowing code bars.

- 1920x1080, 60 fps, 60.0 s, H.264 + AAC stereo
- Picture: Three.js (vendored, r181) rendered in headless Chrome on the Metal GPU, with 8-24 sample motion blur
- Sound: one Mixkit track, cut to the film's bar grid, plus 40 Mixkit sound effects placed on the picture
- Framework: a HyperFrames composition (`index.html`); the picture is a pure function of time

## Layout

| Path | What |
| --- | --- |
| `index.html` | HyperFrames composition: canvas, soundtrack, 60 s timeline |
| `src/main.js` | Scene timeline and `renderAt(t)` (motion-blur accumulation) |
| `src/mascot.js`, `src/lib/*` | The mascot (SDF-modelled), materials, stage, post-processing, helpers |
| `src/scenes/*` | void (birth, terminal, outro), ocean, forest, canyon, cosmos |
| `src/data/analysis.js` | Generated: five-band loudness of the real soundtrack, drives the chest equaliser |
| `scripts/build-audio.mjs` | Edits the music, places the effects, masters, writes the analysis and the cue sheet |
| `scripts/render.mjs` | Frame renderer: seeks the page, captures PNG, streams into ffmpeg |
| `scripts/*.mjs` | Dev tools: stills, sync check, beat grid, sound-effect inspection, timing probes |
| `assets/audio/` | Source audio (Mixkit), `manifest.json`, built `score.wav` / `score.mp3`, `cue-sheet.json` |
| `vendor/` | three.js and GSAP, served locally |
| `renders/mascot-film.mp4` | The finished film |

## Rebuild

```bash
node scripts/build-audio.mjs                      # soundtrack -> assets/audio/score.wav, src/data/analysis.js
node scripts/render.mjs --lossless --workers 3 --out ../mascot-film-masters/master_lossless.mkv
ffmpeg -y -i ../mascot-film-masters/master_lossless.mkv -i assets/audio/score.wav \
  -vf "scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p" \
  -c:v libx264 -preset slow -crf 17 -profile:v high -pix_fmt yuv420p -g 120 \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv \
  -c:a aac -b:a 320k -ar 48000 -movflags +faststart -t 60 renders/mascot-film.mp4
# the encoder leaves primaries/transfer untagged; write the BT.709 tags into the bitstream
ffmpeg -y -i renders/mascot-film.mp4 -c copy \
  -bsf:v h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1 \
  -movflags +faststart renders/mascot-film-tagged.mp4 && mv renders/mascot-film-tagged.mp4 renders/mascot-film.mp4
```

The lossless mezzanine (6.1 GB) is kept in `../mascot-film-masters/`, outside this folder: HyperFrames
refuses to plan a project larger than 2 GB, and the master would trip that limit. It is only needed to
re-encode without rendering again, and can be deleted.

Or render straight to the delivery file (no mezzanine):

```bash
node scripts/render.mjs --audio assets/audio/score.wav --crf 17 --out renders/mascot-film.mp4
```

`npx hyperframes lint` and `npx hyperframes snapshot` work on the same composition. `npx hyperframes render`
is not verified here: on this machine a 2-second test clip did not finish in 14 minutes with three Chrome
workers at full load, so the film is rendered with `scripts/render.mjs` (about 0.2 s per frame). The
soundtrack is declared in `index.html` as a HyperFrames audio track, so a HyperFrames render is expected
to carry it.

Stills for review: `node scripts/shoot.mjs --t 3.6,12.6,29.3 --out /tmp/shots` (`--q 'mb=8'` adds motion blur).

## Sound

- Music: "Cat Walk" by Arulo, Mixkit Stock Music Free License. Played 7.7 % slower (plain resampling, so
  130 BPM becomes exactly 120 BPM), cut at bar lines with two splices, and shaped with filters: it opens up
  during the birth, goes under water for the dive, softens in the forest, builds before the DJ drop.
- Effects: 40 files from Mixkit, Mixkit Sound Effects Free License. Every cue (time, file, level, pitch) is
  listed in `assets/audio/cue-sheet.json`; sources and licences for all downloaded files are in
  `assets/audio/manifest.json`.
- Master: -14 LUFS integrated, true peak below -1 dBFS.

The Mixkit licences allow commercial and non-commercial use in online videos, social posts, podcasts and ads.
They do not cover TV or radio broadcast, CDs/DVDs or video games; check <https://mixkit.co/license/> before
using the film in those media.

## Code licences

three.js (MIT) and GSAP (GreenSock standard no-charge licence) are vendored unmodified under `vendor/`.
HyperFrames is Apache-2.0. The mascot, scenes, shaders and scripts in this folder were written for this film.
