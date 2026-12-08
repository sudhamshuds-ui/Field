/**
 * Effects: optional looks laid over the picture, all off by default. Most are driven by
 * the wave itself, so they read as the surface reacting rather than a filter on top.
 * They are part of the settings, so recordings capture changes to them like any other.
 */

export type EffectType =
  | 'aberration'
  | 'refraction'
  | 'bloom'
  | 'grain'
  | 'scramble'
  | 'trails'
  | 'scanlines'
  | 'vignette'

/** One effect in the stack: its type, whether it shows, and its slider values. */
export type EffectLayer = {
  type: EffectType
  on: boolean
  values: Record<string, number>
}

export type EffectControl = {
  key: string
  label: string
  min: number
  max: number
  step: number
  unit: string
  value: number
}

export type EffectDef = {
  type: EffectType
  name: string
  /** The settings popover's title, when it differs from the name. */
  title?: string
  /** One line for the settings popover. */
  note: string
  controls: EffectControl[]
}

export const EFFECT_DEFS: EffectDef[] = [
  {
    type: 'aberration',
    name: 'Aberration',
    title: 'Chromatic aberration',
    note: 'Splits red and blue along the ripples. Lens adds a steady split toward the edges.',
    controls: [
      { key: 'ripple', label: 'Ripple', min: 0, max: 100, step: 1, unit: '', value: 55 },
      { key: 'lens', label: 'Lens', min: 0, max: 100, step: 1, unit: '', value: 0 },
    ],
  },
  {
    type: 'refraction',
    name: 'Refraction',
    note: 'The ripples bend the picture beneath them, like light through water.',
    controls: [{ key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '', value: 50 }],
  },
  {
    type: 'bloom',
    name: 'Bloom',
    note: 'A soft glow from the brightest tiles into the black.',
    controls: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '', value: 45 },
      { key: 'radius', label: 'Radius', min: 0, max: 100, step: 1, unit: '', value: 50 },
      { key: 'threshold', label: 'Threshold', min: 0, max: 100, step: 1, unit: '', value: 55 },
    ],
  },
  {
    type: 'grain',
    name: 'Grain',
    note: 'Fine film grain. It also hides banding in video exports.',
    controls: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '', value: 30 },
      { key: 'size', label: 'Size', min: 1, max: 4, step: 0.5, unit: 'px', value: 1 },
    ],
  },
  {
    type: 'scramble',
    name: 'Scramble',
    note: 'Characters flicker through random values as a ripple passes, then settle.',
    controls: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '', value: 60 },
      { key: 'speed', label: 'Speed', min: 0, max: 100, step: 1, unit: '', value: 50 },
    ],
  },
  {
    type: 'trails',
    name: 'Trails',
    note: 'Moving tiles leave a short afterimage that fades.',
    controls: [{ key: 'length', label: 'Length', min: 0, max: 100, step: 1, unit: '', value: 45 }],
  },
  {
    type: 'scanlines',
    name: 'Scanlines',
    note: 'Fine horizontal lines, like a screen.',
    controls: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '', value: 35 },
      { key: 'spacing', label: 'Spacing', min: 2, max: 8, step: 0.5, unit: 'px', value: 3 },
    ],
  },
  {
    type: 'vignette',
    name: 'Vignette',
    note: 'Darkens toward the edges of the frame.',
    controls: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '', value: 50 },
      { key: 'size', label: 'Size', min: 0, max: 100, step: 1, unit: '', value: 55 },
    ],
  },
]

export const EFFECT_TYPES: EffectType[] = EFFECT_DEFS.map((d) => d.type)
export const MAX_EFFECTS = EFFECT_DEFS.length

export function effectDef(type: EffectType): EffectDef {
  return EFFECT_DEFS.find((d) => d.type === type) ?? EFFECT_DEFS[0]
}

/** A new layer of a type, at its default values. */
export function newLayer(type: EffectType, values: Record<string, number> = {}): EffectLayer {
  const def = effectDef(type)
  const out: Record<string, number> = {}
  for (const c of def.controls) out[c.key] = values[c.key] ?? c.value
  return { type, on: true, values: out }
}

/** Starting points that replace the whole stack. */
export const EFFECT_PRESETS: { id: string; name: string; layers: () => EffectLayer[] }[] = [
  { id: 'clean', name: 'Clean', layers: () => [] },
  {
    id: 'lens',
    name: 'Lens',
    layers: () => [newLayer('refraction', { amount: 55 }), newLayer('aberration', { ripple: 60, lens: 15 }), newLayer('grain', { amount: 22 })],
  },
  {
    id: 'glow',
    name: 'Glow',
    layers: () => [newLayer('bloom', { amount: 55, radius: 60, threshold: 50 }), newLayer('grain', { amount: 28 }), newLayer('vignette', { amount: 40, size: 60 })],
  },
  {
    id: 'signal',
    name: 'Signal',
    layers: () => [newLayer('scramble', { amount: 70, speed: 55 }), newLayer('aberration', { ripple: 70, lens: 0 }), newLayer('grain', { amount: 30 })],
  },
  {
    id: 'screen',
    name: 'Screen',
    layers: () => [
      newLayer('bloom', { amount: 40, radius: 45, threshold: 55 }),
      newLayer('aberration', { ripple: 35, lens: 30 }),
      newLayer('scanlines', { amount: 35, spacing: 3 }),
      newLayer('vignette', { amount: 55, size: 50 }),
    ],
  },
  {
    id: 'drift',
    name: 'Drift',
    layers: () => [newLayer('trails', { length: 55 }), newLayer('bloom', { amount: 35, radius: 70, threshold: 60 }), newLayer('grain', { amount: 20 })],
  },
]

/** Clean up a stack from storage or a recording: known types, once each, values in range. */
export function normalizeEffects(input: unknown): EffectLayer[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<EffectType>()
  const out: EffectLayer[] = []
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Partial<EffectLayer>
    if (typeof r.type !== 'string' || !(EFFECT_TYPES as string[]).includes(r.type)) continue
    const type = r.type as EffectType
    if (seen.has(type)) continue
    seen.add(type)
    const values: Record<string, number> = {}
    const given = r.values && typeof r.values === 'object' ? r.values : {}
    for (const c of effectDef(type).controls) {
      const v = given[c.key]
      values[c.key] = typeof v === 'number' && Number.isFinite(v) ? Math.min(c.max, Math.max(c.min, v)) : c.value
    }
    out.push({ type, on: r.on !== false, values })
  }
  return out
}

/** An effect's values if it is in the stack and showing, otherwise null. */
export function activeEffect(layers: EffectLayer[], type: EffectType): Record<string, number> | null {
  const l = layers.find((x) => x.type === type)
  return l && l.on ? l.values : null
}
