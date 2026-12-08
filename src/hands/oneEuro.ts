/**
 * The One Euro filter (Casiez, Roussel and Vogel, 2012): a low-pass filter whose cutoff
 * rises with speed. Slow movement is smoothed hard, so a hand held still stays still;
 * fast movement passes through with little lag, so a quick stroke still feels direct.
 */
export class OneEuro {
  private x: number | null = null
  private dx = 0
  private t = 0

  /**
   * minCutoff (Hz): smoothing at rest; lower is steadier.
   * beta: how fast the cutoff rises with speed (per unit of the value per second).
   */
  private minCutoff: number
  private beta: number
  private dCutoff: number

  constructor(minCutoff: number, beta: number, dCutoff = 1) {
    this.minCutoff = minCutoff
    this.beta = beta
    this.dCutoff = dCutoff
  }

  reset() {
    this.x = null
    this.dx = 0
  }

  filter(value: number, timeMs: number): number {
    if (this.x === null) {
      this.x = value
      this.dx = 0
      this.t = timeMs
      return value
    }
    const dt = Math.max(1e-3, (timeMs - this.t) / 1000)
    this.t = timeMs
    const rawDx = (value - this.x) / dt
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx)
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx)
    this.x += alpha(cutoff, dt) * (value - this.x)
    return this.x
  }
}

function alpha(cutoff: number, dt: number) {
  const tau = 1 / (2 * Math.PI * cutoff)
  return 1 / (1 + tau / dt)
}
