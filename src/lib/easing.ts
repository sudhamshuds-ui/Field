/**
 * The "Field" easing, traced from a hand-drawn speed curve: a gentle start, a surge to
 * full speed about 18% of the way in, a quick drop, then a long slow glide. The sketch
 * ended at about a sixth of top speed; the last stretch is tapered to zero so moves land
 * softly instead of stopping dead.
 *
 * No cubic-bezier has that shape, so it is built from the speed samples: integrate speed
 * into progress, then use it in JS (fieldEase) and in CSS as linear() (FIELD_EASE_CSS).
 */

// (time, speed relative to peak), traced from the sketch.
const SPEED: [number, number][] = [
  [0, 0.095],
  [0.044, 0.19],
  [0.078, 0.44],
  [0.1, 0.83],
  [0.133, 0.95],
  [0.178, 1],
  [0.233, 0.95],
  [0.278, 0.78],
  [0.322, 0.54],
  [0.356, 0.38],
  [0.411, 0.3],
  [0.522, 0.22],
  [0.678, 0.175],
  [0.811, 0.16],
  [0.9, 0.12],
  [1, 0],
]

const N = 2000

function speedAt(t: number): number {
  for (let i = 1; i < SPEED.length; i++) {
    const [t1, v1] = SPEED[i]
    if (t <= t1) {
      const [t0, v0] = SPEED[i - 1]
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0)
    }
  }
  return SPEED[SPEED.length - 1][1]
}

/** Progress at N+1 evenly spaced times: speed lightly smoothed, then integrated. */
const PROGRESS: Float64Array = (() => {
  const raw = new Float64Array(N + 1)
  for (let i = 0; i <= N; i++) raw[i] = speedAt(i / N)
  const half = 20
  const smooth = new Float64Array(N + 1)
  for (let i = 0; i <= N; i++) {
    let sum = 0
    for (let j = -half; j <= half; j++) sum += raw[Math.min(N, Math.max(0, i + j))]
    smooth[i] = sum / (2 * half + 1)
  }
  const pos = new Float64Array(N + 1)
  for (let i = 1; i <= N; i++) pos[i] = pos[i - 1] + (smooth[i] + smooth[i - 1]) / 2
  for (let i = 0; i <= N; i++) pos[i] /= pos[N]
  return pos
})()

/** Progress (0..1) at time x (0..1). */
export function fieldEase(x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const f = x * N
  const i = Math.floor(f)
  return PROGRESS[i] + (PROGRESS[i + 1] - PROGRESS[i]) * (f - i)
}

/** The same curve as CSS linear(): denser points where it bends most (the first half). */
export const FIELD_EASE_CSS: string = (() => {
  const times: number[] = []
  for (let i = 0; i <= 24; i++) times.push((i / 24) * 0.5)
  for (let i = 1; i <= 10; i++) times.push(0.5 + (i / 10) * 0.5)
  return `linear(${times.map((t) => `${fieldEase(t).toFixed(4)} ${(t * 100).toFixed(2)}%`).join(', ')})`
})()
