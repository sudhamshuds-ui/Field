import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision'

/** One landmark in the mirrored camera image: x 0..1 left to right as you see yourself, y 0..1 down. */
export type Point = { x: number; y: number }

/** One hand found in a camera frame: 21 landmarks (MediaPipe's order) and which hand. */
export type SeenHand = { points: Point[]; side: 'Left' | 'Right' }

export type TrackerFrame = { hands: SeenHand[]; time: number }

/**
 * Served from public/ by this site: the model is committed, and the WebAssembly runtime
 * is copied there from node_modules before dev and build (scripts/copy-mediapipe.mjs).
 * Nothing loads from another server, and no video leaves the computer.
 */
const WASM_BASE = '/mediapipe/wasm'
const MODEL = '/mediapipe/hand_landmarker.task'

export class CameraError extends Error {
  kind: 'blocked' | 'missing' | 'busy' | 'unsupported' | 'model'

  constructor(kind: CameraError['kind'], message: string) {
    super(message)
    this.kind = kind
  }
}

/**
 * The camera and the hand model. start() asks for the camera and loads the model; then
 * every new camera frame is run through the model and handed to onFrame.
 */
export class HandTracker {
  readonly video: HTMLVideoElement
  private stream: MediaStream | null = null
  private landmarker: HandLandmarker | null = null
  private stopped = false
  private lastVideoTime = -1
  private lastStamp = 0
  private frameHandle = 0

  private onFrame: (frame: TrackerFrame) => void

  constructor(onFrame: (frame: TrackerFrame) => void) {
    this.onFrame = onFrame
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.autoplay = true
    this.video = video
  }

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError('unsupported', 'This browser cannot use the camera here. Try Chrome, Safari or Arc on a Mac.')
    }
    // Camera and model in parallel: the permission prompt and the download overlap.
    const camera = this.openCamera()
    const model = this.loadModel()
    // If one fails, the other must not be left running.
    const [cam, mod] = await Promise.allSettled([camera, model])
    if (cam.status === 'rejected' || mod.status === 'rejected') {
      this.stop()
      throw cam.status === 'rejected' ? cam.reason : (mod as PromiseRejectedResult).reason
    }
    if (this.stopped) return
    this.loop()
  }

  private async openCamera() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
      })
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new CameraError(
          'blocked',
          'Camera access is blocked. Allow it from the camera icon in the address bar, and on a Mac check System Settings › Privacy & Security › Camera for your browser. Then try again.',
        )
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new CameraError('missing', 'No camera found. Connect one and try again.')
      if (name === 'NotReadableError' || name === 'AbortError') throw new CameraError('busy', 'The camera is in use by another app. Close it there and try again.')
      throw new CameraError('unsupported', 'The camera could not start.')
    }
    if (this.stopped) {
      this.releaseCamera()
      return
    }
    this.video.srcObject = this.stream
    await this.video.play().catch(() => {})
    if (this.video.readyState < 2) {
      await new Promise<void>((resolve) => this.video.addEventListener('loadeddata', () => resolve(), { once: true }))
    }
  }

  private async loadModel() {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE)
      const options = {
        runningMode: 'VIDEO' as const,
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.5,
      }
      try {
        this.landmarker = await HandLandmarker.createFromOptions(vision, { ...options, baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' } })
      } catch {
        // No usable GPU path in this browser: the CPU is slower but works everywhere.
        this.landmarker = await HandLandmarker.createFromOptions(vision, { ...options, baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' } })
      }
    } catch {
      throw new CameraError('model', 'Hand tracking could not load. Check your connection and try again.')
    }
    if (this.stopped) this.landmarker?.close()
  }

  /** One pass per new camera frame (the video's own clock), never twice for the same frame. */
  private loop = () => {
    if (this.stopped) return
    const video = this.video
    const schedule = () => {
      if (this.stopped) return
      if ('requestVideoFrameCallback' in video) this.frameHandle = video.requestVideoFrameCallback(this.loop)
      else this.frameHandle = requestAnimationFrame(this.loop)
    }
    if (this.landmarker && video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime
      // The model needs strictly increasing timestamps.
      const now = Math.max(performance.now(), this.lastStamp + 1)
      this.lastStamp = now
      let result: HandLandmarkerResult | null = null
      try {
        result = this.landmarker.detectForVideo(video, now)
      } catch {
        result = null
      }
      if (result) this.onFrame({ hands: readHands(result), time: now })
    }
    schedule()
  }

  stop() {
    this.stopped = true
    if ('cancelVideoFrameCallback' in this.video) this.video.cancelVideoFrameCallback(this.frameHandle)
    cancelAnimationFrame(this.frameHandle)
    this.releaseCamera()
    this.landmarker?.close()
    this.landmarker = null
  }

  private releaseCamera() {
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
  }
}

function readHands(result: HandLandmarkerResult): SeenHand[] {
  return result.landmarks.map((lms, i) => {
    const label = result.handedness[i]?.[0]?.categoryName
    return {
      // Mirror, so the picture behaves like a mirror: move right, the brush goes right.
      points: lms.map((p) => ({ x: 1 - p.x, y: p.y })),
      side: label === 'Left' ? 'Left' : 'Right',
    }
  })
}
