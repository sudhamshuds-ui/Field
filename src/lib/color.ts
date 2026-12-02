export type Rgb = [number, number, number]

export function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min
  return Math.min(max, Math.max(min, n))
}

export function colorToRgb(input: unknown): Rgb {
  if (typeof input === 'string') return hexToRgb(input)
  if (input && typeof input === 'object') {
    const o = input as Record<string, unknown>
    const r = num(o.r)
    const g = num(o.g)
    const b = num(o.b)
    if (r !== null && g !== null && b !== null) {
      const scale = r > 1 || g > 1 || b > 1 ? 255 : 1
      return [clamp(r / scale, 0, 1), clamp(g / scale, 0, 1), clamp(b / scale, 0, 1)]
    }
  }
  return [0, 0, 0]
}

export function colorToHex(input: unknown): string {
  const [r, g, b] = colorToRgb(input)
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

export function colorToCss(input: unknown): string {
  return colorToHex(input)
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function srgbToOklab(rgb: Rgb): Rgb {
  const r = srgbChannelToLinear(rgb[0])
  const g = srgbChannelToLinear(rgb[1])
  const b = srgbChannelToLinear(rgb[2])
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function hexToRgb(hex: string): Rgb {
  let h = hex.trim().replace('#', '')
  if (h.length === 3 || h.length === 4) {
    h = h
      .slice(0, 3)
      .split('')
      .map((c) => c + c)
      .join('')
  }
  if (h.length < 6 || Number.isNaN(Number.parseInt(h.slice(0, 6), 16))) return [0, 0, 0]
  const v = Number.parseInt(h.slice(0, 6), 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

function byte(channel: number): string {
  return Math.round(clamp(channel, 0, 1) * 255)
    .toString(16)
    .padStart(2, '0')
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
