# Field

A browser tool for a calm grid of tiles. The screen starts empty. Drawing reveals tiles in the next palette colour, and a ripple carries that colour outward and shifts the tiles already there. See SPEC.md for the behaviours that stay fixed.

## Run it

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install
npm run dev
```

Open the address the terminal prints (usually `http://127.0.0.1:4317`).

```bash
npm run build
```

The static site is the `dist` folder. On Vercel, use the Vite preset (build `npm run build`, output `dist`). There is no server.

## Using it

The picture fills the window. The panel is on the left. **Hide**, or the H key when you are not typing, puts it away. Sliders apply as you drag them.

Move across the picture to send a ripple outward. It follows how fast you move, travels a short way, then fades. A still pointer does not keep stirring. Tiles run to the edge of the window and ease smaller there.

### Presets

- **Intelligence** is the default: a slow heatmap, small tiles, a tight gap.
- **Cellular** uses a cellular pattern, letters, and a cooler palette.
- **Ridged** uses ridged noise, words, and a warm palette.
- **Randomise** picks a new combination and keeps any picture you uploaded.
- **Save** stores a named preset in this browser. **Delete** removes one you saved. Built-in names stay.
- **Share link** copies a URL of the current settings. The uploaded picture or video is not included.

### Look

- **Tile size** — how big each square is, in pixels. Smaller is closer to the reference.
- **Gap** — the black joint between tiles. About 1 is a hairline.
- **Palette** — Iris, Aurora, Prism, Lagoon, Heat, or Ember. Each runs through many hues.
- **Pattern** — smooth, cellular, or ridged.
- **Scale** — how large the colour forms are.
- **Seed** — a different arrangement.
- **Cutoff** — tiles quieter than this shrink away. Higher leaves more black. The edges fade as well.
- **Characters** — numbers, letters, symbols, or nothing.

### Motion

- **Speed** — how fast the colours drift and how fast a ripple travels.
- **Ripple strength** — how hard a moving pointer or a click pushes colour, size, and the mesh.
- **Smoothness** — how viscous it is. Higher is softer. Ripples are modest and usually fade before they reach the edge of the screen. The border absorbs anything that does arrive, and tiles ease smaller toward that edge.

### Source

Optional. Upload an image or a looping video. **Picture** blends from the generated field to the picture’s brightness.

### Export

- **Resolution** — the window, or a fixed frame.
- **Save PNG** downloads one frame. The panel is not in the file.
- **Video seconds** and **Record video**. The file is WebM, or MP4 when the browser can record it.

## What you are looking at

It is a flat grid. A slow noise field sets the colour, the size, and the opacity of each tile, and the edges of the screen ease away to black. A viscous blur carries pointer movement across the lattice: tiles brighten, grow, and shift together, then settle when the pointer stops.
