# Field

A browser piece: liquid shapes made of numbered tiles on black. The screen starts empty. Moving the pointer paints smooth shapes of tiles, coloured by a slowly flowing, marbled gradient, and sends ripples through them that darken as they pass and bounce off the edges of the screen. See SPEC.md for the behaviours that stay fixed.

## Run it

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install
npm run dev
```

Open the address the terminal prints.

```bash
npm run build
```

The static site is the `dist` folder. On Vercel, `vercel.json` sets the Vite build (`npm run build`, output `dist`), and each push to `main` deploys. There is no server.

## Using it

The picture fills the region left of the controls panel. **H** collapses the panel to a Controls pill; **F** toggles fullscreen. On a phone the controls live behind the round button in the top-right corner: tap it, pick a group, and use the back arrow to return.

- **Auto** keeps it painting on its own with 1 to 6 **Cursors**; **Seed** and **Shuffle** change their paths and the colour field.
- **Brush size**: how wide each stroke paints and how big a ripple it starts.
- **Tiles**: size and spacing.
- **Colours**: click a swatch to edit it (picker, opacity, eyedropper, Hex, RGB, HSL or HSB), **+** to pick a new one, **Presets** to load a built-in palette.
- **Characters**: two-digit numbers, or your own boxes of one or two characters.
- **Canvas**: Fit, 16:9, 9:16, 1:1 or 4:5.
- **Loop**: turns the piece into a seamless loop of 10, 20, 30 or 60 s, for screensavers and backgrounds. Auto cursors follow closed paths, and everything that drifts comes back to where it started. With Loop on, the Export button renders one loop straight away (no recording): it first lets the piece settle into its cycle (a few loops of simulation, quick on a real GPU) so the loop starts mid-motion, and tells you if the seam might show.
- **Presets**: the Colours and Effects preset buttons show the active preset, with "(edited)" once you change it and "Custom" when it no longer resembles one. Picking it again undoes your edits.
- **Effects**: **+** adds an effect, **Presets** loads a whole look (Lens, Glow, Signal, Screen, Drift, or Clean for none). Each row has an eye to hide it, a dropdown to swap it, a settings button for its sliders, and **−** to remove it. Chromatic aberration and refraction follow the ripples; bloom, grain, scramble, trails, scanlines and vignette are there too. Effects are recorded and exported like any other setting.
- **Export**: PNG, MP4 or PNG sequence (zip), at screen size, 1080p or 4K, 30 or 60 fps. For MP4 and PNG sequence the button is **Record**: it records what you do (gestures and setting changes) for the length set in the ••• menu (5, 10 or 20 s counts down; ∞ runs until Stop), then exports it, rendered frame by frame so it is smooth whatever your device managed live. **Export again** re-renders the last take.
- **Move** the pointer or drag a finger to paint. Shapes only grow while you move; a still pointer adds nothing.
- **Click** or tap to send a larger ripple.
- **F** toggles fullscreen.

Tiles inside a shape are full size. Toward a shape's rim they step down in size, and a rim tile splits once into four. Ripples stretch and squash the tiles like a connected mesh, then it eases back to rest. When you stop, the shape shrinks away tile by tile.

With the system's reduce-motion setting on, tiles hold still and ripples are calmer; painting and colour stay.

## Hands

On a computer with a camera, **Hands › Camera** in the panel lets you paint with your hands instead of the mouse. Switching it on opens a small prompt; **Turn on camera** asks for access, and the X closes the prompt and switches Camera off again. `/hands` opens the page with Camera already switched on. Recording and export work as usual.

- **Point** and move to paint. Your index fingertip is the brush, shown as a ring on the picture.
- **Pinch** (thumb to index) to send a ripple, like a click.
- **Make a fist** to lift the brush and move without painting.
- **Two hands** paint two strokes at once.

The card in the bottom-left shows what the camera sees, mirrored, with a dashed **reach box**: moving your hand across that box moves the brush across the whole picture. The box takes the canvas's shape (wide for 16:9, tall for 9:16), so it changes when you change the ratio. The arrow folds the card down to a button.

Hand tracking is MediaPipe's Hand Landmarker, running in the page. The camera picture never leaves the computer. The model (`public/mediapipe/hand_landmarker.task`) is committed; its WebAssembly runtime is copied from `node_modules` into `public/mediapipe/wasm` before `npm run dev` and `npm run build` (`scripts/copy-mediapipe.mjs`). Phones and tablets don't show the Hands section.

## How it works

Everything runs on the GPU in `src/engine/`, one frame at a time:

1. **Wave**: a height field carries the ripples. Its edges reflect, and damping settles it to zero.
2. **Mesh**: column and row edges follow the wave's slope, quickly, then ease back over about three quarters of a second.
3. **Paint**: where the pointer moves, paint and ink are laid down and carried by the wave. A coverage budget keeps the lit area to about half the screen.
4. **Tiles**: once per frame, each quarter tile gets its size (from the paint) and one flat colour (from the flowing palette field, tinted by the ink and shaded by the ripple ring).
5. **Display**: draws the tiles in their deformed cells, with white two-digit numbers.
6. **Effects** (only when one is showing): the display pass draws into a buffer instead of the screen; a compose pass adds refraction, chromatic aberration, bloom (a small blur pyramid) and trails, and a finish pass adds scanlines, vignette and grain. Scramble is part of the display pass.

Timing is per second, not per frame, so 60 Hz and 120 Hz screens behave the same.

## Claude Code skills

`.claude/skills/` holds Emil Kowalski's design and animation skills (MIT, see `LICENSE-emilkowalski` there), for example `/improve-animations` and `/review-animations`.
