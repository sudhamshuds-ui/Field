import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, getFirstEncodableVideoCodec } from 'mediabunny'
import { Zip, ZipPassThrough } from 'fflate'
import type { Engine, Take } from '../engine/createEngine.ts'

/**
 * Exports render a take frame by frame on a fixed clock (Engine.renderTake), so videos
 * never drop frames and can be any size, whatever the device managed live.
 */

export type ExportFormat = 'png' | 'mp4' | 'frames'
/** Screen size, or the frame's short side in pixels. */
export type ExportSize = 'screen' | '1080' | '2160'

type Job = {
  onProgress?: (done: number) => void
  signal?: AbortSignal
  /** Loops: at most this many seconds to settle before the first frame. */
  settleSeconds?: number
  /** Filled in while rendering, for a loop: how well its end meets its start. */
  probe?: LoopProbe
}

/**
 * Watches a loop as it renders, on small copies of each frame. seam: the jump from the
 * last frame back to the first, as a multiple of an ordinary frame-to-frame step (about 1
 * means no visible seam). minCoverage: the sparsest frame's lit share of the picture.
 */
export class LoopProbe {
  seam = 0
  minCoverage = 1
  /** Seconds the loop ran before its first frame, and whether it came round exactly. */
  settleSeconds = 0
  converged = false
  private readonly small = document.createElement('canvas')
  private readonly ctx: CanvasRenderingContext2D | null
  private first: Uint8ClampedArray | null = null
  private prev: Uint8ClampedArray | null = null
  private stepSum = 0
  private steps = 0

  private readonly engine: Engine

  constructor(engine: Engine) {
    this.engine = engine
    this.small.width = 96
    this.small.height = 54
    this.ctx = this.small.getContext('2d', { willReadFrequently: true })
  }

  settled(info: { seconds: number; settled: boolean }) {
    this.settleSeconds = info.seconds
    this.converged = info.settled
  }

  /** Call straight after a frame is drawn, before anything is awaited. */
  frame(canvas: HTMLCanvasElement) {
    this.minCoverage = Math.min(this.minCoverage, this.engine.coverage())
    const ctx = this.ctx
    if (!ctx) return
    ctx.drawImage(canvas, 0, 0, this.small.width, this.small.height)
    const px = ctx.getImageData(0, 0, this.small.width, this.small.height).data
    if (!this.first) this.first = px
    if (this.prev) {
      this.stepSum += diff(this.prev, px)
      this.steps += 1
    }
    this.prev = px
  }

  finish() {
    if (!this.first || !this.prev || this.steps === 0) return
    const typical = this.stepSum / this.steps
    this.seam = diff(this.prev, this.first) / Math.max(typical, 1e-6)
  }
}

/** Mean absolute difference of two RGBA images, 0..255. */
function diff(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let sum = 0
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
  }
  return sum / ((a.length / 4) * 3)
}

/** Export size for the frame's aspect: even numbers (video encoders need them). */
export function exportDimensions(engine: Engine, size: ExportSize): { width: number; height: number } {
  const f = engine.frameSize()
  const aspect = f.width / Math.max(1, f.height)
  let width: number
  let height: number
  if (size === 'screen') {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    width = f.width * dpr
    height = f.height * dpr
  } else {
    const short = Number(size)
    if (aspect >= 1) {
      height = short
      width = short * aspect
    } else {
      width = short
      height = short / aspect
    }
  }
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return { width: even(width), height: even(height) }
}

/** One frame, as a PNG. */
export async function exportPng(engine: Engine, size: ExportSize, job: Job = {}): Promise<Blob> {
  const { width, height } = exportDimensions(engine, size)
  const take = engine.clipTake(1 / 60)
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  try {
    await engine.renderTake(take, {
      width,
      height,
      fps: 60,
      signal: job.signal,
      onProgress: job.onProgress,
      // Copy in the same task as the draw: the drawing buffer is not preserved.
      onFrame: (canvas) => void copy.getContext('2d')?.drawImage(canvas, 0, 0),
    })
  } finally {
    engine.disposeTake(take)
  }
  return toPng(copy)
}

/** A take as an MP4 (H.264 where the browser can encode it; VP9 or AV1 otherwise). */
export async function exportMp4(
  engine: Engine,
  take: Take,
  size: ExportSize,
  fps: number,
  job: Job = {},
): Promise<Blob> {
  const { width, height } = exportDimensions(engine, size)
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height })
  if (!codec) throw new Error('This browser cannot encode video at this size. Try 1080p, or Chrome or Safari.')
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  const source = new CanvasSource(engine.canvas, { codec, bitrate: QUALITY_HIGH, keyFrameInterval: 2 })
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()
  try {
    await engine.renderTake(take, {
      width,
      height,
      fps,
      signal: job.signal,
      onProgress: job.onProgress,
      settleSeconds: job.settleSeconds,
      onSettled: (info) => job.probe?.settled(info),
      // add() captures the canvas immediately, then waits for the encoder to have room.
      onFrame: (canvas, index) => {
        job.probe?.frame(canvas)
        return source.add(index / fps, 1 / fps)
      },
    })
    job.probe?.finish()
    await output.finalize()
  } catch (error) {
    await output.cancel()
    throw error
  }
  const buffer = output.target.buffer
  if (!buffer) throw new Error('The video came out empty.')
  return new Blob([buffer], { type: 'video/mp4' })
}

/** A take as numbered PNGs in a zip (field-0001.png, ...). */
export async function exportFrames(
  engine: Engine,
  take: Take,
  size: ExportSize,
  fps: number,
  job: Job = {},
): Promise<Blob> {
  const { width, height } = exportDimensions(engine, size)
  const count = Math.max(1, Math.round(take.duration * fps))
  const digits = Math.max(4, String(count).length)
  const parts: Uint8Array[] = []
  let failure: Error | null = null
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => (finish = resolve))
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      failure = error
      finish()
      return
    }
    parts.push(chunk)
    if (final) finish()
  })
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  const ctx = copy.getContext('2d')
  if (!ctx) throw new Error('Could not prepare the frames.')
  await engine.renderTake(take, {
    width,
    height,
    fps,
    signal: job.signal,
    onProgress: job.onProgress,
    settleSeconds: job.settleSeconds,
    onSettled: (info) => job.probe?.settled(info),
    onFrame: async (canvas, index) => {
      job.probe?.frame(canvas)
      ctx.drawImage(canvas, 0, 0)
      const png = await toPng(copy)
      // PNGs are already compressed: store them as they are.
      const file = new ZipPassThrough(`field-${String(index + 1).padStart(digits, '0')}.png`)
      zip.add(file)
      file.push(new Uint8Array(await png.arrayBuffer()), true)
    },
  })
  job.probe?.finish()
  zip.end()
  await finished
  if (failure) throw failure
  return new Blob(parts as BlobPart[], { type: 'application/zip' })
}

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not make the PNG.'))), 'image/png'),
  )
}
