import { create } from 'zustand'
import { createDefaultParams, type PaletteId } from './params.ts'

export type Aspect = 'free' | '16:9' | '9:16' | '1:1' | '4:5'
export const ASPECTS: Aspect[] = ['free', '16:9', '9:16', '1:1', '4:5']

/** Width over height for a fixed aspect, or null for "fit the window". */
export function aspectRatio(aspect: Aspect): number | null {
  if (aspect === 'free') return null
  const [w, h] = aspect.split(':').map(Number)
  return w / h
}

export type PanelKind = 'base' | 'leva'

export type Settings = {
  auto: boolean
  seed: number
  tileSize: number
  gap: number
  palette: PaletteId | 'custom'
  customColors: string[]
  aspect: Aspect
}

type Store = Settings & {
  panelOpen: boolean
  /** True when the last open/close came from the keyboard (shown without animation). */
  panelInstant: boolean
  set: (patch: Partial<Settings>) => void
  togglePanel: (fromKeyboard: boolean) => void
  reset: () => void
}

function defaults(): Settings {
  const p = createDefaultParams()
  return {
    auto: p.auto,
    seed: p.noiseSeed,
    tileSize: p.tileSize,
    gap: p.gap,
    palette: p.palette,
    customColors: p.customColors,
    aspect: 'free',
  }
}

export const useSettings = create<Store>((set) => ({
  ...defaults(),
  panelOpen: true,
  panelInstant: false,
  set: (patch) => set(patch),
  togglePanel: (fromKeyboard) => set((s) => ({ panelOpen: !s.panelOpen, panelInstant: fromKeyboard })),
  reset: () => set(defaults()),
}))

export function randomSeed(): number {
  return Math.floor(Math.random() * 1000)
}

export const HEX = /^#?([0-9a-f]{6})$/i

/** "#AbC123" or "abc123" to "#abc123"; null if it is not a 6-digit hex colour. */
export function normalizeHex(input: string): string | null {
  const m = HEX.exec(input.trim())
  return m ? `#${m[1].toLowerCase()}` : null
}
