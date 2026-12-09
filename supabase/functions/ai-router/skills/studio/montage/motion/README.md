# Montage motion renderer (Remotion)

The second render path for montage: a designed, template-driven composition instead of the
ffmpeg filter graph in `../render.py`. Same input contract (clips, captions, brand, cta, price,
music), same Daytona sandbox, different output quality ceiling.

## What runs where

- `src/data/spec.ts` is the timeline: scene list with frame lengths snapped to the beat grid
  (90 bpm -> 20 frames per beat at 30 fps), clip name, kicker and caption per scene.
- `src/Montage.tsx` composes the scenes, puts the gold sweep on every cut, mixes the music bed
  and places the sound design.
- `src/scenes/*` are the templates: intro, clip scene (product reveal / grind / brew / people),
  price card, end card. Adding a template is one file plus one line in the spec.
- `src/lib/motion.tsx` holds the type system (word-by-word rise with a mask, kicker, gold rules),
  the grade (vignette, grain, warm glow) and the wipe.

## Assets are uploaded, not committed

`public/` holds what the render needs and `.gitignore` keeps it out of git:

```
public/clips/*.mp4     customer clips (or licensed stock)
public/audio/*.wav     sound design, synthesised with ffmpeg (ours, no licence)
public/music.m4a       music bed
public/fonts/*.ttf     Tajawal (OFL) for Arabic type weights
public/noise.png       grain plate
```

`node montage-tools/build_motion_assets.sh` regenerates the sound design and the grain plate.

## Render

```
npm install
npx remotion render src/index.ts Montage out/montage.mp4 \
  --concurrency=4 --browser-executable=/usr/bin/chromium --gl=swangle
```

Chromium ships in the sandbox image. It cannot be downloaded at render time: the sandbox cannot
reach remotion.media. The sandbox also resolves `localhost` to IPv6 only, which breaks Remotion's
frame extraction, so the image writes `127.0.0.1 localhost` into `/etc/hosts`.
