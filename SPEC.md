# Field specification

Locked behaviours. A change may not alter one of these unless the request names that item and asks for the change. Before finishing, check every item and report the result.

The base look is the round-3 build: Iris by default, with Aurora, Prism, Lagoon, Heat, and Ember. A float fluid simulation advances with real elapsed time. Ripples are a wave. The hover spot is small. The canvas is the full viewport. Tile size defaults to 18. Characters are numbers, letters, or symbols.

## Locked

- The picture is a flat grid of square tiles with characters inside. No 3D, no face, no logo, no captions, no recursive subdivision, and no words mode.
- There is no controls panel. The picture is fixed: Intelligence, tile size 18, gap 0, Reference, Smooth, scale 1.65, seed 18, cutoff 0.63, numbers, speed 0, ripple strength 0.42, smoothness 0.82, persistence 0.50, reveal radius 0.42. Cutoff still shapes the ragged edge of a revealed region.
- Motion stays smooth and calm. It never becomes chaotic.
- The wave deforms tile width and height independently. Column and row edges move with the wave gradient, and neighbouring tiles share those edges, so one cell widens only as its neighbour narrows. Edges stay ordered and never cross. A tile stays inside its deformed cell. There is no subdivision. The mesh follows the wave quickly, then eases back to rest on a soft tail of about three quarters of a second so the stretch and the push do not stop dead.
- Every move and every click sends a ripple outward. Later strokes still ripple. The wave decays, is absorbed before the edge, and returns to exact zero with no leftover jitter.
- A ripple never saturates a region to flat white or a blown-out blob.
- Tiles scale down toward the screen edge, and both the ripple and the mesh slow down in that same band so they die out before the frame.
- The canvas and the pointer cover the window edge to edge. F toggles fullscreen and the canvas resizes. A finger drag is pointer movement: it spawns, pushes nearby tiles, and sends a ripple. A tap is a click. The page does not scroll, zoom, or bounce. Lifting the finger clears the pointer so it cannot keep spawning.
- The spot written directly under the pointer stays small. The traveling crest is what spreads.
- Settling is frame-rate independent, on a float buffer, and finishes quickly and smoothly.
- Colour lives on the tiles, in a dye the flow carries. A spawn injects a palette colour, and ripples drag that dye so the gradient forms in the mesh and keeps changing as the wave moves. Each tile shows that field across its own face, sampled per pixel, so the colour flows through a tile and continues into its neighbours. Reference is the round-14 palette: navy, teal, blue, cyan, violet, magenta, amber, and pale. Iris, Aurora, Prism, Lagoon, Heat, and Ember stay available. Green is not forced in.
- Dye mixes like wet paint: advected by the flow, with a little curl and a wider blur than the tiles themselves, blended in OKLab so edges stay streaky instead of turning grey. The colour travels about a tenth faster than the tiles and spreads across more of them.
- After a tile has appeared, a slow drift in the noise is still visible. It does not fill the screen by itself.
- The screen starts empty. Tiles spawn only while the pointer is moving, button up or down, at the round-9 amount. A still pointer adds nothing. A ripple crest reveals tiles only during that motion.
- Hover and click never fill a huge solid region. A density cap and an energy cap keep the field broken into tiles with gaps. Tiles also shrink away with the travelling ripple, so a resting field does not stay filled.
- Ripples stay the round-3 travelling wave: every move and click sends one, a click is larger, later ones do not saturate, and the wave settles to exact zero with no vibration.
- A moving pointer keeps spawning tiles for as long as it keeps moving, at the round-9 amount. Spawning stops the moment the pointer is still. There is no cooldown while it is moving.
- The cursor pushes only nearby tiles. The push and the spawn fall off with distance, a tenth tighter than before, and tiles far from the pointer are not dragged with it.
- Tiles under and near the cursor stay at full size. The cursor still pushes only nearby tiles. Numbers on the tiles are always pure white. One gesture produces one batch. Tiles die once, by scaling down to nothing, a fifth faster than the round-13 life. Opacity stays full until the scale reaches zero. Once a tile is shrinking, a later wave crest cannot grow it again. Only a new pointer movement can spawn there.

## Checks before finishing

1. Empty start: no tiles until input.
2. A hover while the pointer is moving, button up, leaves many tiles at full colour. They are not one solid slab. A still pointer adds none.
3. A click while moving sends a larger ripple that travels and shifts nearby tiles. Tiles under the cursor stay full size, and the numbers stay white.
4. After the pointer stops, the same batch shrinks to zero once. It does not fade, and it does not reappear. After the wave dies: no buzzing, and the mesh offset is gone.
5. Near the edge: tiles are smaller and the motion has slowed.
6. No panel and no Hide button. F toggles fullscreen. The canvas has no margin.
7. Moving the pointer shifts tiles only near it. A cluster far from the pointer does not travel with the cursor.
8. No tile crosses a neighbour. A ripple stretches some cells and squashes others, and the shared edge moves with both.
9. A finger drag on a phone spawns and ripples. A tap clicks. Lifting the finger does not leave a stuck pointer.
