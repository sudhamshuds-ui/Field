import { useEffect } from 'react'
import { Leva, button, folder, useControls } from 'leva'
import { PALETTE_IDS } from '../params.ts'
import { ASPECTS, randomSeed, useSettings, type Settings } from '../settings.ts'
import type { Actions } from '../App.tsx'

/** Leva shows a fixed number of custom colour inputs. */
const CUSTOM_SLOTS = 6

function slots(colors: string[]): string[] {
  return Array.from({ length: CUSTOM_SLOTS }, (_, i) => colors[i] ?? colors[colors.length - 1] ?? '#ffffff')
}

/** Push a value into the store only if it is new, so Leva and the store never ping-pong. */
function put<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (useSettings.getState()[key] !== value) useSettings.getState().set({ [key]: value } as Partial<Settings>)
}

export function LevaPanel({ actions }: { actions: Actions }) {
  const open = useSettings((s) => s.panelOpen)

  const [, setLeva] = useControls(() => {
    const s = useSettings.getState()
    const custom = slots(s.customColors)
    const colourInputs = Object.fromEntries(
      custom.map((c, i) => [
        `colour${i + 1}`,
        {
          value: c,
          label: `Colour ${i + 1}`,
          render: (get: (path: string) => unknown) => get('Look.palette') === 'custom',
          onChange: (v: string, _path: string, ctx: { initial: boolean }) => {
            if (ctx.initial) return
            const next = slots(useSettings.getState().customColors)
            next[i] = v
            useSettings.getState().set({ customColors: next })
          },
        },
      ]),
    )
    return {
      Motion: folder({
        auto: { value: s.auto, label: 'Auto', onChange: (v: boolean) => put('auto', v) },
        seed: { value: s.seed, min: 0, max: 999, step: 1, label: 'Seed', onChange: (v: number) => put('seed', v) },
        Shuffle: button(() => useSettings.getState().set({ seed: randomSeed() })),
      }),
      Look: folder({
        tileSize: {
          value: s.tileSize,
          min: 8,
          max: 40,
          step: 1,
          label: 'Tile size',
          onChange: (v: number) => put('tileSize', v),
        },
        gap: { value: s.gap, min: 0, max: 6, step: 0.5, label: 'Spacing', onChange: (v: number) => put('gap', v) },
        palette: {
          value: s.palette,
          options: [...PALETTE_IDS, 'custom'],
          label: 'Palette',
          onChange: (v: Settings['palette']) => put('palette', v),
        },
        ...colourInputs,
      }),
      Canvas: folder({
        aspect: {
          value: s.aspect,
          options: ASPECTS,
          label: 'Aspect',
          onChange: (v: Settings['aspect']) => put('aspect', v),
        },
        Fullscreen: button(() => actions.toggleFullscreen()),
      }),
      Export: folder({
        'Save PNG': button(() => actions.savePng()),
      }),
      'Reset to defaults': button(() => useSettings.getState().reset()),
    }
  })

  // Changes made elsewhere (shuffle, reset, the other panel) show up in Leva.
  useEffect(
    () =>
      useSettings.subscribe((s, prev) => {
        const patch: Record<string, unknown> = {}
        if (s.auto !== prev.auto) patch.auto = s.auto
        if (s.seed !== prev.seed) patch.seed = s.seed
        if (s.tileSize !== prev.tileSize) patch.tileSize = s.tileSize
        if (s.gap !== prev.gap) patch.gap = s.gap
        if (s.palette !== prev.palette) patch.palette = s.palette
        if (s.aspect !== prev.aspect) patch.aspect = s.aspect
        if (s.customColors !== prev.customColors) {
          slots(s.customColors).forEach((c, i) => (patch[`colour${i + 1}`] = c))
        }
        if (Object.keys(patch).length) setLeva(patch)
      }),
    [setLeva],
  )

  return (
    <div data-ui>
      <Leva hidden={!open} titleBar={{ title: 'Field', filter: false }} />
    </div>
  )
}
