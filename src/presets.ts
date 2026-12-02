import {
  copyParams,
  createDefaultParams,
  normalize,
  type Params,
} from './params.ts'

export type BuiltInId = 'intelligence' | 'cellular' | 'ridged'

export const BUILT_INS: { id: BuiltInId; name: string }[] = [
  { id: 'intelligence', name: 'Intelligence' },
  { id: 'cellular', name: 'Cellular' },
  { id: 'ridged', name: 'Ridged' },
]

const STORAGE_KEY = 'field.userPresets.v1'

export function builtInParams(id: BuiltInId): Params {
  const p = createDefaultParams()
  if (id === 'intelligence') return p
  if (id === 'cellular') {
    return normalize({
      ...p,
      pattern: 'worley',
      palette: 'lagoon',
      noiseScale: 2.4,
      noiseSeed: 41,
      tileSize: 20,
      cutoff: 0.36,
      content: 'letters',
      speed: 0.22,
      smoothness: 0.86,
    })
  }
  return normalize({
    ...p,
    pattern: 'ridged',
    palette: 'ember',
    noiseScale: 1.9,
    noiseSeed: 63,
    tileSize: 22,
    cutoff: 0.38,
    content: 'symbols',
    speed: 0.2,
    smoothness: 0.84,
  })
}

export function loadUserPresets(): Record<string, Params> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, Partial<Params>>
    const out: Record<string, Params> = {}
    for (const [name, value] of Object.entries(parsed)) {
      if (!name || !value) continue
      out[name.slice(0, 48)] = normalize(value)
    }
    return out
  } catch {
    return {}
  }
}

export function saveUserPresets(presets: Record<string, Params>) {
  const stored: Record<string, Params> = {}
  for (const [name, value] of Object.entries(presets)) stored[name] = normalize(value)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
}

export function isBuiltInName(name: string): boolean {
  return BUILT_INS.some((b) => b.name.toLowerCase() === name.trim().toLowerCase())
}

export function applyNamed(name: string, user: Record<string, Params>, target: Params): boolean {
  const built = BUILT_INS.find((b) => b.name === name)
  if (built) {
    copyParams(builtInParams(built.id), target)
    return true
  }
  const found = user[name]
  if (!found) return false
  copyParams(found, target)
  return true
}

export function randomise(target: Params) {
  const rnd = (a: number, b: number) => a + Math.random() * (b - a)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]
  target.tileSize = Math.round(rnd(14, 26))
  target.gap = rnd(0.5, 2)
  target.speed = rnd(0.12, 0.45)
  target.strength = rnd(0.35, 0.85)
  target.smoothness = rnd(0.6, 0.92)
  target.palette = pick(['reference', 'iris', 'aurora', 'prism', 'lagoon', 'heat', 'ember'] as const)
  target.pattern = pick(['simplex', 'worley', 'ridged'] as const)
  target.noiseScale = rnd(1.1, 3)
  target.noiseSeed = Math.floor(Math.random() * 1000)
  target.cutoff = rnd(0.22, 0.5)
  target.persistence = rnd(0.35, 0.7)
  target.reveal = rnd(0.28, 0.55)
  target.content = pick(['numbers', 'numbers', 'letters', 'symbols', 'none'] as const)
}
