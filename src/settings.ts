import { create } from 'zustand'
import { createDefaultParams, PALETTES, PALETTE_IDS, type PaletteId } from './params.ts'
import { colorToHex, colorToRgb } from './lib/color.ts'
import type { ExportFormat, ExportSize } from './lib/exporters.ts'
import type { EffectLayer } from './effects.ts'

export type Aspect = 'free' | '16:9' | '9:16' | '1:1' | '4:5'
export const ASPECTS: Aspect[] = ['free', '16:9', '9:16', '1:1', '4:5']

/** Width over height for a fixed aspect, or null for "fit the region". */
export function aspectRatio(aspect: Aspect): number | null {
  if (aspect === 'free') return null
  const [w, h] = aspect.split(':').map(Number)
  return w / h
}

export type Characters = 'numbers' | 'custom'

export const MAX_COLORS = 12
export const MAX_TOKENS = 16

export type Settings = {
  auto: boolean
  /** Auto cursors on screen (1 to 6). */
  cursors: number
  /** Brush size, 5 to 100: how wide each stroke paints and how big a ripple it starts. */
  brush: number
  seed: number
  tileSize: number
  gap: number
  /** The colour stops the field is painted with (2 to MAX_COLORS). */
  colors: string[]
  characters: Characters
  /** Custom tile text: each entry is one or two characters. */
  tokens: string[]
  aspect: Aspect
  /** Effects over the picture, in stack order. Empty by default. */
  effects: EffectLayer[]
  /** Loop: cursors and the colour drift repeat exactly, and motion exports one seamless loop. */
  loop: boolean
  /** Loop length in seconds (10, 20, 30 or 60). */
  loopSeconds: number
  /** The colour preset last loaded (null after the swatches stop resembling it), for its label. */
  colorPreset: PaletteId | null
  /** The effects preset last loaded, likewise. */
  effectPreset: string | null
  exportFormat: ExportFormat
  exportSize: ExportSize
  exportFps: 30 | 60
  /**
   * Length in seconds: a recording stops itself after it (0 = until Stop), and without a
   * recording exports render this much from now (10 s when it is 0).
   */
  clipSeconds: number
}

type Store = Settings & {
  panelOpen: boolean
  /** True when the last open/close came from the keyboard (shown without animation). */
  panelInstant: boolean
  /** Export's ••• : frame rate and length shown in place. */
  exportMore: boolean
  setExportMore: (open: boolean) => void
  set: (patch: Partial<Settings>) => void
  togglePanel: (fromKeyboard: boolean) => void
  reset: () => void
}

/** A built-in palette as `count` evenly spaced stops. */
export function presetColors(id: PaletteId, count = 8): string[] {
  const src = PALETTES[id]
  return Array.from({ length: count }, (_, i) => {
    const x = (i / (count - 1)) * (src.length - 1)
    const k = Math.min(src.length - 2, Math.floor(x))
    const f = x - k
    const a = colorToRgb(src[k])
    const b = colorToRgb(src[k + 1])
    return colorToHex({ r: a[0] + (b[0] - a[0]) * f, g: a[1] + (b[1] - a[1]) * f, b: a[2] + (b[2] - a[2]) * f })
  })
}

/** Display names. The default palette's id stays 'reference' in code. */
const PRESET_NAMES: Partial<Record<PaletteId, string>> = { reference: 'Dusk' }

export const PRESETS: { id: PaletteId; name: string }[] = PALETTE_IDS.map((id) => ({
  id,
  name: PRESET_NAMES[id] ?? id[0].toUpperCase() + id.slice(1),
}))

function defaults(): Settings {
  const p = createDefaultParams()
  return {
    auto: p.auto,
    cursors: p.cursors,
    brush: Math.round(p.reveal * 100),
    seed: p.noiseSeed,
    tileSize: p.tileSize,
    gap: p.gap,
    colors: presetColors('reference'),
    characters: 'numbers',
    tokens: p.tokens,
    aspect: 'free',
    effects: [],
    loop: false,
    loopSeconds: 20,
    colorPreset: 'reference',
    effectPreset: 'clean',
    exportFormat: 'mp4',
    exportSize: '1080',
    exportFps: 60,
    clipSeconds: 10,
  }
}

export const useSettings = create<Store>((set) => ({
  ...defaults(),
  panelOpen: true,
  panelInstant: false,
  exportMore: false,
  setExportMore: (open) => set({ exportMore: open }),
  set: (patch) => set(patch),
  togglePanel: (fromKeyboard) => set((s) => ({ panelOpen: !s.panelOpen, panelInstant: fromKeyboard })),
  reset: () => set(defaults()),
}))

const HEX = /^#?([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})$/i

/**
 * "#AbC123", "abc123", "#abc" to "#aabbcc"; "#rrggbbaa" keeps its opacity (dropped when
 * fully opaque). Null if it is not a hex colour.
 */
export function normalizeHex(input: string): string | null {
  const m = HEX.exec(input.trim())
  if (!m) return null
  let h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  h = h.toLowerCase()
  if (h.length === 8 && h.endsWith('ff')) h = h.slice(0, 6)
  return `#${h}`
}

/** Keep at most two characters (emoji count as one). */
export function clipToken(text: string): string {
  return Array.from(text.replace(/\s+/g, '')).slice(0, 2).join('')
}

/** Phones and short landscape screens get the corner menu instead of the side panel. */
export const NARROW_QUERY = '(max-width: 700px), (max-height: 500px)'
