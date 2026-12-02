import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string'
import { normalize, snapshotParams, type Params } from '../params.ts'

export function encodeParams(params: Params): string {
  const payload = JSON.stringify({ v: 1, p: snapshotParams(params) })
  return compressToEncodedURIComponent(payload)
}

export function decodeParams(hash: string): Params | null {
  try {
    const raw = hash.startsWith('#') ? hash.slice(1) : hash
    if (!raw) return null
    const json = decompressFromEncodedURIComponent(raw)
    if (!json) return null
    const data = JSON.parse(json) as { v?: number; p?: Partial<Params> }
    if (!data || data.v !== 1 || !data.p) return null
    return normalize(data.p)
  } catch {
    return null
  }
}

export function loadInitialParams(): Params {
  if (typeof location !== 'undefined' && location.hash.length > 1) {
    const decoded = decodeParams(location.hash)
    if (decoded) return decoded
  }
  return normalize(null)
}

export function hasSharedHash(): boolean {
  return typeof location !== 'undefined' && location.hash.length > 1 && decodeParams(location.hash) !== null
}
