/**
 * CPU twin of SIM_FRAG. Same blur, damping, sponge, deadzone, and fixed substep.
 * Run: node scripts/wave-soak.mjs
 */

const DT = 1 / 640
const BLUR = 0.045
const RADIUS = 0.02 + 0.82 * 0.008
const DAMP = 0.55 + (1 - 0.82) * 0.45
const CLICK = 0.72 + 0.42 * 0.3

function make(w, h) {
  return {
    w,
    h,
    h0: new Float64Array(w * h),
    h1: new Float64Array(w * h),
    v0: new Float64Array(w * h),
    v1: new Float64Array(w * h),
    flip: 0,
  }
}

function readH(field) {
  return field.flip ? field.h1 : field.h0
}
function readV(field) {
  return field.flip ? field.v1 : field.v0
}

function step(field, c2, px, py, impulse) {
  const { w, h } = field
  const a = readH(field)
  const velIn = readV(field)
  const hhOut = field.flip ? field.h0 : field.h1
  const vOut = field.flip ? field.v0 : field.v1
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : a[y * w + x])
  let peak = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const hc = a[i]
      const hL = at(x - 1, y)
      const hR = at(x + 1, y)
      const hD = at(x, y - 1)
      const hU = at(x, y + 1)
      const avg = (hL + hR + hD + hU) * 0.25
      const hb = hc * (1 - BLUR) + avg * BLUR
      const lap = hL + hR + hD + hU - 4 * hb
      let vel = velIn[i] + lap * c2 * DT
      vel *= Math.exp(-DAMP * DT)
      let hh = hb + vel * DT
      const u = (x + 0.5) / w
      const v = (y + 0.5) / h
      const dx = (u - px) * w
      const dy = (v - py) * h
      const dist = Math.hypot(dx, dy) / h
      const g = Math.exp(-(dist * dist) / Math.max(RADIUS * RADIUS, 1e-5))
      const room = 1 - smooth(0.5, 0.95, Math.abs(hh))
      hh += g * impulse * room
      const rim = Math.min(u, 1 - u, v, 1 - v)
      const sponge = smooth(0.2, 0.0, rim)
      const kill = Math.exp(-DT * sponge * 22)
      hh *= kill
      vel *= kill
      hh = Math.min(1, Math.max(-1, hh))
      vel = Math.min(5, Math.max(-5, vel))
      if (Math.abs(hh) < 0.01 && Math.abs(vel) < 0.08 && Math.abs(lap) < 0.04) {
        const fade = Math.exp(-DT * 12)
        hh *= fade
        vel *= fade
      }
      if (Math.abs(hh) < 0.0008 && Math.abs(vel) < 0.008) {
        hh = 0
        vel = 0
      }
      if (!Number.isFinite(hh) || !Number.isFinite(vel)) {
        throw new Error(`non-finite at ${x},${y}`)
      }
      hhOut[i] = hh
      vOut[i] = vel
      peak = Math.max(peak, Math.abs(hh))
    }
  }
  field.flip ^= 1
  return peak
}

function smooth(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0 || 1e-6)))
  return t * t * (3 - 2 * t)
}

function run(field, seconds, c2, inject) {
  const steps = Math.round(seconds / DT)
  let peak = 0
  for (let n = 0; n < steps; n++) {
    const hit = inject ? inject(n * DT) : null
    peak = Math.max(peak, step(field, c2, hit?.x ?? 0.5, hit?.y ?? 0.5, hit?.q ?? 0))
  }
  return peak
}

function maxAbs(field) {
  const a = readH(field)
  const b = readV(field)
  let h = 0
  let v = 0
  for (let i = 0; i < a.length; i++) {
    h = Math.max(h, Math.abs(a[i]))
    v = Math.max(v, Math.abs(b[i]))
  }
  return { h, v }
}

function radiusOf(field, cx, cy, level) {
  const { w, h } = field
  const a = readH(field)
  let best = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (Math.abs(a[y * w + x]) > level) {
        best = Math.max(best, Math.hypot(x + 0.5 - cx, y + 0.5 - cy))
      }
    }
  }
  return best
}

function zero(field) {
  field.h0.fill(0)
  field.h1.fill(0)
  field.v0.fill(0)
  field.v1.fill(0)
  field.flip = 0
}

const failures = []
function expect(cond, msg) {
  if (!cond) failures.push(msg)
  console.log(`${cond ? 'ok' : 'FAIL'}  ${msg}`)
}

// 1. Nyquist at production wave speed. Must die, not grow.
{
  const w = 64
  const field = make(w, w)
  for (let i = 0; i < field.h0.length; i++) {
    const x = i % w
    const y = (i / w) | 0
    field.h0[i] = (x + y) % 2 === 0 ? 0.3 : -0.3
  }
  const c = 274
  const before = maxAbs(field).h
  run(field, 0.25, c * c, null)
  const after = maxAbs(field)
  expect(after.h < before * 0.05, `checkerboard ${before.toFixed(3)} -> ${after.h.toFixed(4)} in 0.25s`)
  run(field, 1.5, c * c, null)
  const rest = maxAbs(field)
  expect(rest.h === 0 && rest.v === 0, `checkerboard rests at 0 (h=${rest.h}, v=${rest.v})`)
}

// 2. Repeated clicks and drags for 30s, UV-matched speed on a 160-wide grid.
{
  const w = 160
  const h = 90
  const field = make(w, h)
  const c = 274 * (w / 640)
  const c2 = c * c
  const clicks = []
  for (let i = 0; i < 8; i++) {
    clicks.push({ t: 0.4 + i * 2.4, x: 0.3 + (i % 4) * 0.12, y: 0.35 + (i % 3) * 0.12 })
  }
  const dragStart = 20
  let peakClick = []
  let farthest = 0
  const tEnd = 30
  const frames = Math.round(tEnd * 60)
  for (let f = 0; f < frames; f++) {
    const t = f / 60
    let q = 0
    let px = 0.5
    let py = 0.5
    for (const c0 of clicks) {
      if (Math.abs(t - c0.t) < 0.5 / 60) {
        q += CLICK
        px = c0.x
        py = c0.y
      }
    }
    if (t >= dragStart && t < 26) {
      const u = (t - dragStart) / 6
      px = 0.25 + u * 0.5
      py = 0.4 + Math.sin(u * Math.PI * 2) * 0.12
      const speedN = 0.8
      q += Math.pow(speedN, 0.65) * (14 + 0.42 * 16) * (1 / 60)
    }
    const sub = Math.round((1 / 60) / DT)
    let local = 0
    for (let s = 0; s < sub; s++) {
      local = Math.max(local, step(field, c2, px, py, s === 0 ? q : 0))
    }
    if (q >= CLICK * 0.9) {
      const ix = Math.min(w - 1, Math.max(0, Math.floor(px * w)))
      const iy = Math.min(h - 1, Math.max(0, Math.floor(py * h)))
      peakClick.push(Math.abs(readH(field)[iy * w + ix]))
    }
    if (t > 0.4 && t < 2.2) {
      farthest = Math.max(farthest, radiusOf(field, clicks[0].x * w, clicks[0].y * h, 0.05))
    }
  }
  const mid = maxAbs(field)
  expect(peakClick.length === 8, `saw ${peakClick.length} clicks`)
  expect(peakClick.every((p) => p > 0.35), `every click still lifts the field (${peakClick.map((p) => p.toFixed(2)).join(', ')})`)
  const reach = farthest / w
  expect(reach > 0.12, `coarse-grid ripple still leaves the cursor (${(reach * 100).toFixed(0)}% of width)`)
  run(field, 3, c2, null)
  const rest = maxAbs(field)
  expect(rest.h === 0 && rest.v === 0, `after 30s of hits, 3s rest is exact 0 (h=${rest.h}, v=${rest.v})`)
  const quiet = run(field, 2, c2, null)
  expect(quiet === 0, `stays at rest with no input (peak ${quiet})`)
  console.log(`mid-run peak height ${mid.h.toFixed(3)}, ripple reach ${(reach * 100).toFixed(0)}% of width`)
}

// 3. Travel on a production-sized grid, one click at the centre.
{
  const w = 400
  const h = 225
  const field = make(w, h)
  const c = 274
  step(field, c * c, 0.5, 0.5, CLICK)
  let farthest = 0
  const steps = Math.round(1.6 / DT)
  for (let n = 0; n < steps; n++) {
    step(field, c * c, 0.5, 0.5, 0)
    if (n % 40 === 0) farthest = Math.max(farthest, radiusOf(field, w * 0.5, h * 0.5, 0.05))
  }
  const reach = farthest / w
  expect(reach > 0.28, `production ripple reaches ${(reach * 100).toFixed(0)}% of the width`)
  run(field, 2.5, c * c, null)
  const rest = maxAbs(field)
  expect(rest.h === 0 && rest.v === 0, `production ripple rests at 0 (h=${rest.h}, v=${rest.v})`)
}

// 4. Production CFL with a smooth drop, then rest.
{
  const w = 96
  const h = 96
  const field = make(w, h)
  const c = 274
  step(field, c * c, 0.5, 0.5, CLICK)
  const lifted = maxAbs(field).h
  run(field, 2.5, c * c, null)
  const rest = maxAbs(field)
  expect(lifted > 0.4, `production-speed drop lifts ${lifted.toFixed(2)}`)
  expect(rest.h === 0 && rest.v === 0, `production-speed drop rests at 0 (h=${rest.h}, v=${rest.v})`)
  zero(field)
}

if (failures.length) {
  console.error(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nwave soak passed')
