# Field specification

Locked behaviours. A change may not alter one of these unless the request names that item and asks for the change. Before finishing, check every item and report the result.

The look follows the reference video: liquid shapes made of numbered tiles on black, coloured by a slowly flowing, marbled gradient, with ripples that travel, darken as they pass, and bounce off the frame. The canvas is the full viewport. Tile size defaults to 18. Characters are numbers, letters, or symbols.

## Locked

- The picture is a flat mesh of tiles with characters inside, on black. No 3D, no face, no logo, no captions, and no words mode.
- A controls panel sits in a solid column on the right; the canvas lives in the region to its left, never under it. H collapses the panel to a Controls pill and the canvas takes the full width. The panel sets: auto mode and seed, tile size and spacing, colour stops (with presets), tile characters (numbers, or custom boxes of one or two characters), aspect ratio (Fit, 16:9, 9:16, 1:1, 4:5), and export; F toggles fullscreen. Auto mode never pauses: it keeps painting at a varying pace for as long as it is on, and hands over to real input, resuming about a second after it stops. A fixed ratio shows the canvas on a dark grey surround with a hairline edge. The canvas never resizes for the panel or the ratio: the frame eases instead on the Field easing (src/lib/easing.ts, traced from a hand-drawn speed curve: a gentle start, a surge to full speed about 18% in, then a long glide to a soft stop): in step with the panel's slide, 240 ms open and 200 ms close; a ratio change over 320 ms; a change that interrupts a moving frame carries on at full speed; H is instant, so the picture never stretches or jumps. Ripples reflect off the frame, and tiles beyond it are gone. Defaults: tile size 18, spacing 0, seed 18, numbers, Reference colours, Fit, auto off; speed 0, ripple strength 0.42, smoothness 0.82, persistence 0.50, reveal radius 0.42.
- Motion stays smooth and calm. It never becomes chaotic.
- **Shapes.** Strokes paint smooth, round, liquid shapes. There are no ragged noise cuts and no random holes. A slow, large wobble keeps rims organic.
- **Graded rim.** Inside a shape tiles are full size. Toward its rim they step down in size, and a tile on the rim splits once into four quarter tiles, each sized by its own paint. One level only, never deeper.
- **Mesh.** The wave deforms tile width and height independently. Column and row edges move with the wave gradient, and neighbouring tiles (and the four quarters of a split tile) share those edges, so one cell widens only as its neighbour narrows. Edges stay ordered and never cross. The outer frame of the mesh stays pinned to the screen edge. The mesh follows the wave quickly, then eases back to rest on a soft tail of about three quarters of a second.
- **Ripples.** Every move and every click sends a ripple outward. A click is larger. Ripples reflect off the screen edges instead of being absorbed, bounce once or twice, then the wave decays and returns to exact zero with no leftover jitter. A ripple never saturates a region to flat white or a blown-out blob.
- **Ripple ring.** Tiles darken as the travelling crest and the trough behind it pass, so a darker ring spreads through a shape. The ring is shading only; it does not remove tiles.
- **Edges.** Tiles run full size to the frame. The canvas and the pointer cover the window edge to edge. F toggles fullscreen, the canvas resizes, and the picture carries over. A finger drag is pointer movement: it spawns, pushes nearby tiles, and sends a ripple. A tap is a click. The page does not scroll, zoom, or bounce. Lifting the finger clears the pointer so it cannot keep spawning.
- **Colour.** Each tile shows one flat colour that keeps changing. The colour comes from a broad, slowly flowing, marbled palette field (a few colour bands per screen), dragged by the ripples, so a large shape always holds a gradient and never one static colour. Each stroke's ink tints that field. The palette's near-black first stop and palest last stop are not used for tiles. Reference is the default palette: navy, teal, blue, cyan, violet, magenta, amber, and pale. Iris, Aurora, Prism, Lagoon, Heat, and Ember stay available.
- **Coverage budget.** Shapes may be large and solid, but the share of the screen that is lit has a budget (about half). Past it, new paint thins out and older tiles die a little sooner, so the screen never settles into one static grid.
- Settling is frame-rate independent: 60 Hz and 120 Hz screens paint, erode, and settle at the same rate.
- The screen starts empty. Tiles spawn only while the pointer is moving, button up or down. A still pointer adds nothing and does not stir tiles. A ripple crest reveals tiles only during that motion.
- The cursor pushes only nearby tiles, and the push eases out once the pointer stops, leaves, or the finger lifts.
- Tiles under and near the cursor stay at full size. Numbers on the tiles are always pure white. One gesture produces one batch. A shape dies from its rim inward: rim tiles shrink and split while tiles inside stay full size until the receding edge reaches them, so a dying shape never turns into a uniform grid of dots. Each tile dies once, by scaling down to nothing, and a tile that has started shrinking finishes in about half a second. Opacity stays full until the scale reaches zero. Once a tile is shrinking, a later wave crest cannot grow it again. Only a new pointer movement can spawn there.
- With the system's reduce-motion setting on, tiles do not stretch or get pushed and ripples are calmer. Spawning and colour stay.

## Checks before finishing

1. Empty start: no tiles until input.
2. A moving pointer, button up, paints a smooth liquid shape of full-colour tiles with a graded, split rim. A still pointer adds none.
3. A click sends a larger ripple that travels, darkens tiles as it passes, and bounces off the frame. Tiles under the cursor stay full size, and the numbers stay white.
4. After the pointer stops, the batch shrinks to zero once. It does not fade, and it does not reappear. After the wave dies: no buzzing, and the mesh offset is gone.
5. Near the edge: tiles stay full size and the outer mesh edge does not move.
6. The panel is on the right and no tiles appear under it. H collapses it to a Controls pill and the canvas fills the window. F toggles fullscreen and keeps the picture. A fixed ratio shows its edge on a grey surround.
7. Moving the pointer shifts tiles only near it. A cluster far from the pointer does not travel with the cursor.
8. No tile crosses a neighbour. A ripple stretches some cells and squashes others, and the shared edge moves with both.
9. A finger drag on a phone spawns and ripples. A tap clicks. Lifting the finger does not leave a stuck pointer.
10. Painting for a long time never fills the screen with one still, single-colour grid.
