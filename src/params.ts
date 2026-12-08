import { clamp } from './lib/color.ts'
import { normalizeEffects, type EffectLayer } from './effects.ts'

export type Pattern = 'simplex' | 'worley' | 'ridged'
export type ContentMode = 'numbers' | 'letters' | 'symbols' | 'none' | 'tokens'
export type PaletteId = 'reference' | 'iris' | 'aurora' | 'prism' | 'lagoon' | 'heat' | 'ember'
export type ExportPreset = 'viewport' | '1920x1080' | '1080x1920' | '1080x1080' | '1280x720'

export type Params = {
  /** Auto mode: cursors keep painting on their own. */
  auto: boolean
  /** How many auto cursors (1 to 6). */
  cursors: number
  /** Colour stops for the custom palette (used when palette is 'custom'). */
  customColors: string[]
  /** Tile text when content is 'tokens': each entry is one or two characters. */
  tokens: string[]
  tileSize: number
  gap: number
  speed: number
  strength: number
  smoothness: number
  palette: PaletteId | 'custom'
  pattern: Pattern
  noiseScale: number
  noiseSeed: number
  cutoff: number
  persistence: number
  reveal: number
  content: ContentMode
  mediaBlend: number
  mediaName: string
  exportPreset: ExportPreset
  recordSeconds: number
  /** Effects over the picture, in stack order (empty: none). */
  effects: EffectLayer[]
  /** Loop: the cursors and everything that drifts repeat exactly every loopSeconds. */
  loop: boolean
  loopSeconds: number
}

export const PALETTE_IDS: PaletteId[] = ['reference', 'iris', 'aurora', 'prism', 'lagoon', 'heat', 'ember']
export const PATTERNS: Pattern[] = ['simplex', 'worley', 'ridged']
export const CONTENTS: ContentMode[] = ['numbers', 'letters', 'symbols', 'none', 'tokens']
export const EXPORTS: ExportPreset[] = ['viewport', '1920x1080', '1080x1920', '1080x1080', '1280x720']

/** Ten stops, evenly walked by the shader with a smoothstep between each pair. */
export const PALETTES: Record<PaletteId, string[]> = {
  reference: [
    '#070814',
    '#10206e',
    '#0c6f86',
    '#1c3ee0',
    '#14d0c4',
    '#4a3cff',
    '#8a3ad8',
    '#c46bff',
    '#e23a9a',
    '#ff5c8a',
    '#ff8a2a',
    '#ffd15a',
    '#3ec8ff',
    '#d5e4ff',
    '#fff4fb',
  ],
  heat: [
    '#05060e',
    '#0c1878',
    '#1b3ae0',
    '#3a36d6',
    '#6c2cc2',
    '#a82ea8',
    '#e23e88',
    '#ff5640',
    '#ff982e',
    '#fff0c4',
  ],
  ember: [
    '#0a0604',
    '#3a0c10',
    '#8a1420',
    '#d22618',
    '#ff5420',
    '#ff8a28',
    '#ffc45a',
    '#ffe7a4',
    '#fff6e4',
    '#ffffff',
  ],
  iris: [
    '#061018',
    '#0d4f4a',
    '#1fa36e',
    '#2f7dff',
    '#6a3dff',
    '#d23a9a',
    '#ff6a3c',
    '#ffc857',
    '#b8ffe4',
    '#fff6ee',
  ],
  aurora: [
    '#04140e',
    '#0b6b45',
    '#14c4a4',
    '#3ad4ff',
    '#7a5cff',
    '#ff4fa8',
    '#ffb703',
    '#d6ff4a',
    '#fff6d0',
    '#f3fbff',
  ],
  prism: [
    '#160428',
    '#6a1d9a',
    '#2438e0',
    '#00a3c8',
    '#1cbf73',
    '#c6e04a',
    '#ffb703',
    '#ff5d38',
    '#ff4f9a',
    '#f4e8ff',
  ],
  lagoon: [
    '#04141c',
    '#0a3d4a',
    '#0e8f86',
    '#3dcfb6',
    '#dff6c2',
    '#ffe08a',
    '#ff8a5b',
    '#e85d8c',
    '#7a6cff',
    '#eef7ff',
  ],
}

export const STOP_COUNT = 10

/** Loop lengths, in seconds: long enough that the repeat is hard to spot. */
export const LOOP_LENGTHS = [10, 20, 30, 60] as const

export function paletteStops(id: PaletteId): { pos: number; color: string }[] {
  const colors = PALETTES[id] ?? PALETTES.heat
  return colors.map((color, i) => ({
    pos: i / (colors.length - 1),
    color,
  }))
}

export function createDefaultParams(): Params {
  return {
    auto: false,
    cursors: 3,
    customColors: ['#10206e', '#1c3ee0', '#4a3cff', '#c46bff', '#e23a9a', '#ff8a2a'],
    tokens: ['AI', 'ML', '01', '10'],
    tileSize: 18,
    gap: 0,
    speed: 0,
    strength: 0.42,
    smoothness: 0.82,
    palette: 'reference',
    pattern: 'simplex',
    noiseScale: 1.65,
    noiseSeed: 18,
    cutoff: 0.63,
    persistence: 0.5,
    reveal: 0.42,
    content: 'numbers',
    mediaBlend: 0.75,
    mediaName: 'none',
    exportPreset: 'viewport',
    recordSeconds: 6,
    effects: [],
    loop: false,
    loopSeconds: 20,
  }
}

export function normalize(partial: Partial<Params> | null | undefined): Params {
  const base = createDefaultParams()
  if (!partial) return base
  return {
    auto: typeof partial.auto === 'boolean' ? partial.auto : base.auto,
    cursors: clamp(Math.round(numberish(partial.cursors, base.cursors)), 1, 6),
    customColors:
      Array.isArray(partial.customColors) && partial.customColors.every((c) => typeof c === 'string')
        ? partial.customColors.slice(0, 10)
        : base.customColors,
    tokens:
      Array.isArray(partial.tokens) && partial.tokens.every((t) => typeof t === 'string')
        ? partial.tokens.slice(0, 16)
        : base.tokens,
    tileSize: clamp(numberish(partial.tileSize, base.tileSize), 6, 40),
    gap: clamp(numberish(partial.gap, base.gap), 0, 4),
    speed: clamp(numberish(partial.speed, base.speed), 0, 1),
    strength: clamp(numberish(partial.strength, base.strength), 0, 1),
    smoothness: clamp(numberish(partial.smoothness, base.smoothness), 0, 1),
    palette: oneOf(partial.palette, [...PALETTE_IDS, 'custom' as const], base.palette),
    pattern: oneOf(partial.pattern, PATTERNS, base.pattern),
    noiseScale: clamp(numberish(partial.noiseScale, base.noiseScale), 0.6, 5),
    noiseSeed: clamp(numberish(partial.noiseSeed, base.noiseSeed), 0, 999),
    cutoff: clamp(numberish(partial.cutoff, base.cutoff), 0, 0.85),
    persistence: clamp(numberish(partial.persistence, base.persistence), 0, 1),
    reveal: clamp(numberish(partial.reveal, base.reveal), 0, 1),
    content: oneOf(partial.content, CONTENTS, base.content),
    mediaBlend: clamp(numberish(partial.mediaBlend, base.mediaBlend), 0, 1),
    mediaName: typeof partial.mediaName === 'string' ? partial.mediaName.slice(0, 120) : base.mediaName,
    exportPreset: oneOf(partial.exportPreset, EXPORTS, base.exportPreset),
    recordSeconds: clamp(numberish(partial.recordSeconds, base.recordSeconds), 1, 30),
    effects: normalizeEffects(partial.effects),
    loop: typeof partial.loop === 'boolean' ? partial.loop : base.loop,
    loopSeconds: oneOfNumber(partial.loopSeconds, LOOP_LENGTHS, base.loopSeconds),
  }
}

export function copyParams(from: Params, to: Params) {
  const mediaName = to.mediaName
  const next = normalize(from)
  const keys = Object.keys(next) as (keyof Params)[]
  for (const key of keys) {
    if (key === 'mediaName') continue
    ;(to as Record<string, unknown>)[key] = next[key]
  }
  to.mediaName = mediaName
}

export function snapshotParams(p: Params): Params {
  const snap = normalize(p)
  snap.mediaName = 'none'
  return snap
}

function oneOfNumber(value: unknown, options: readonly number[], fallback: number): number {
  return typeof value === 'number' && options.includes(value) ? value : fallback
}

function numberish(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : fallback
}
