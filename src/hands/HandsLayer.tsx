import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Engine, FrameRect } from '../engine/createEngine.ts'
import { Brushes, reachBox, type BrushView } from './brushes.ts'
import { useHands } from './handsState.ts'
import { CameraError, HandTracker, type TrackerFrame } from './tracker.ts'
import './hands.css'

/** The bones of a hand, for the preview (MediaPipe's landmark order). */
const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]

const PREVIEW_W = 220

/** The reach box as drawn on the preview, easing toward the frame's shape. */
type Box = { x0: number; y0: number; w: number; h: number }

/**
 * The camera layer, mounted while the Hands › Camera switch is on: it starts the camera
 * and tracks up to two hands, feeding each as a brush into the engine (painting, ripples
 * and recording work as with a mouse). It shows a ring where each fingertip points, and
 * a small mirrored preview with the reach box, which folds down to a button.
 */
export default function HandsLayer({ engineRef, frame }: { engineRef: RefObject<Engine | null>; frame: FrameRect }) {
  const status = useHands((s) => s.status)
  const error = useHands((s) => s.error)
  const set = useHands((s) => s.set)
  // The camera starts only from the prompt's button: the browser asks for access then.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (!started) set({ status: 'off' })
  }, [started, set])

  const centre = { left: frame.left + frame.width / 2, top: frame.top + frame.height / 2 }
  return (
    <>
      {started && <Camera engineRef={engineRef} frame={frame} onFail={() => setStarted(false)} />}
      {status !== 'running' && (
        <div className="hands-prompt" data-ui style={centre} role="dialog" aria-labelledby="hands-prompt-title">
          <button type="button" className="hands-close" onClick={() => set({ on: false, error: null })} aria-label="Close and switch the camera off">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <h2 id="hands-prompt-title" className="hands-title">
            Control with hands
          </h2>
          {error && (
            <p className="hands-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="p-btn p-primary hands-start"
            disabled={status === 'starting'}
            onClick={() => {
              set({ error: null })
              setStarted(true)
            }}
          >
            {status === 'starting' ? 'Starting camera…' : error ? 'Try again' : 'Turn on camera'}
          </button>
        </div>
      )}
    </>
  )
}

/** The running camera: tracker, brushes, fingertip rings and the preview card. */
function Camera({ engineRef, frame, onFail }: { engineRef: RefObject<Engine | null>; frame: FrameRect; onFail: () => void }) {
  const status = useHands((s) => s.status)
  const collapsed = useHands((s) => s.collapsed)
  const set = useHands((s) => s.set)

  const frameRef = useRef(frame)
  useLayoutEffect(() => {
    frameRef.current = frame
  })
  const trackerRef = useRef<HandTracker | null>(null)
  const brushesRef = useRef<Brushes | null>(null)
  const lastFrame = useRef<TrackerFrame | null>(null)
  const dotsRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const collapsedRef = useRef(collapsed)
  useLayoutEffect(() => {
    collapsedRef.current = collapsed
  })

  const onFailRef = useRef(onFail)
  useLayoutEffect(() => {
    onFailRef.current = onFail
  })

  // Mounted: start the camera. Unmounted (the switch off): stop it and lift every brush.
  useEffect(() => {
    let alive = true
    const tracker = new HandTracker((f) => {
      lastFrame.current = f
      brushes.see(f)
    })
    const brushes = new Brushes(
      (id, at) => engineRef.current?.feedExtra(id, at),
      () => geometry(frameRef.current, tracker.video),
    )
    trackerRef.current = tracker
    brushesRef.current = brushes
    set({ status: 'starting', error: null })
    tracker.start().then(
      () => alive && set({ status: 'running' }),
      (e: unknown) => {
        if (!alive) return
        set({ error: e instanceof CameraError ? e.message : 'The camera could not start.' })
        onFailRef.current()
      },
    )
    return () => {
      alive = false
      tracker.stop()
      brushes.clear()
      trackerRef.current = null
      brushesRef.current = null
      lastFrame.current = null
      useHands.getState().set({ status: 'off' })
    }
  }, [engineRef, set])

  // Every screen frame: move the brushes, draw the fingertip rings and the preview.
  useEffect(() => {
    if (status !== 'running') return
    let raf = 0
    let last = performance.now()
    let box: Box | null = null
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const brushes = brushesRef.current
      const tracker = trackerRef.current
      if (!brushes || !tracker) return
      const views = brushes.tick(now)
      drawDots(dotsRef.current, views, frameRef.current, now)
      // The box follows a canvas ratio change on the frame's own ~320 ms ease.
      const target = reachBox(geometry(frameRef.current, tracker.video))
      box = box ? approach(box, target, 1 - Math.exp(-dt / 0.07)) : target
      if (previewRef.current && !collapsedRef.current) drawPreview(previewRef.current, tracker.video, lastFrame.current, box)
    }
    raf = requestAnimationFrame(draw)
    const dots = dotsRef.current
    return () => {
      cancelAnimationFrame(raf)
      dots?.getContext('2d')?.clearRect(0, 0, dots.width, dots.height)
    }
  }, [status])

  // Keep the ring layer at the window's size and resolution.
  useEffect(() => {
    const canvas = dotsRef.current
    if (!canvas) return
    const fit = () => {
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.round(window.innerWidth * dpr)
      canvas.height = Math.round(window.innerHeight * dpr)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const running = status === 'running'
  return (
    <>
      <canvas ref={dotsRef} className="hands-dots" aria-hidden="true" />
      {running && (
        <div className="hands-dock" data-ui data-collapsed={collapsed}>
          <div className="hands-card" inert={collapsed}>
            <canvas ref={previewRef} className="hands-preview" aria-label="Camera preview, mirrored, with the reach box" role="img" />
            <button type="button" className="hands-fold" onClick={() => set({ collapsed: true })} aria-label="Hide camera preview" aria-expanded={true}>
              <Chevron down />
            </button>
          </div>
          <button
            type="button"
            className="hands-unfold"
            onClick={() => set({ collapsed: false })}
            aria-label="Show camera preview"
            aria-expanded={false}
            tabIndex={collapsed ? 0 : -1}
            aria-hidden={!collapsed}
          >
            <Chevron />
          </button>
        </div>
      )}
    </>
  )
}

function geometry(frame: FrameRect, video: HTMLVideoElement) {
  return {
    frameW: frame.width,
    frameH: frame.height,
    videoAspect: video.videoWidth > 0 ? video.videoWidth / Math.max(1, video.videoHeight) : 4 / 3,
  }
}

function approach(a: Box, b: Box, k: number): Box {
  return { x0: a.x0 + (b.x0 - a.x0) * k, y0: a.y0 + (b.y0 - a.y0) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k }
}

function Chevron({ down = false }: { down?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={down ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} />
    </svg>
  )
}

/** A soft ring where each fingertip points: solid while painting, faint while lifted, a flash on a pinch. */
function drawDots(canvas: HTMLCanvasElement | null, views: BrushView[], frame: FrameRect, now: number) {
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  for (const b of views) {
    const x = frame.left + b.u * frame.width
    const y = frame.top + b.v * frame.height
    const lifted = b.pose === 'lift'
    ctx.save()
    ctx.shadowColor = 'rgba(255,255,255,0.55)'
    ctx.shadowBlur = lifted ? 0 : 12
    ctx.strokeStyle = lifted ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.92)'
    ctx.lineWidth = lifted ? 1.5 : 2
    if (lifted) ctx.setLineDash([3, 4])
    ctx.beginPath()
    ctx.arc(x, y, b.pinching ? 7 : 11, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
    if (!lifted) {
      ctx.fillStyle = 'rgba(255,255,255,0.95)'
      ctx.beginPath()
      ctx.arc(x, y, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    // A pinch: one ring that grows and fades.
    const age = (now - b.pinchedAt) / 420
    if (age >= 0 && age < 1) {
      ctx.strokeStyle = `rgba(255,255,255,${0.8 * (1 - age)})`
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(x, y, 11 + 26 * (1 - (1 - age) ** 3), 0, Math.PI * 2)
      ctx.stroke()
    }
  }
}

/** The mirrored camera picture, the reach box, and each hand's bones. */
function drawPreview(canvas: HTMLCanvasElement, video: HTMLVideoElement, f: TrackerFrame | null, box: Box) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const vw = video.videoWidth || 4
  const vh = video.videoHeight || 3
  const dpr = window.devicePixelRatio || 1
  const w = PREVIEW_W
  const h = Math.round((w * vh) / vw)
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    canvas.style.height = `${h}px`
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.save()
  ctx.translate(w, 0)
  ctx.scale(-1, 1)
  if (video.readyState >= 2) ctx.drawImage(video, 0, 0, w, h)
  ctx.restore()
  // Dim outside the reach box, so the part that maps onto the picture stands out.
  ctx.fillStyle = 'rgba(8,8,12,0.55)'
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.rect(box.x0 * w, box.y0 * h, box.w * w, box.h * h)
  ctx.fill('evenodd')
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.strokeRect(box.x0 * w + 0.5, box.y0 * h + 0.5, box.w * w - 1, box.h * h - 1)
  ctx.setLineDash([])

  if (!f) return
  for (const hand of f.hands) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (const [a, b] of BONES) {
      ctx.moveTo(hand.points[a].x * w, hand.points[a].y * h)
      ctx.lineTo(hand.points[b].x * w, hand.points[b].y * h)
    }
    ctx.stroke()
    const tip = hand.points[8]
    ctx.fillStyle = '#7a5cff'
    ctx.beginPath()
    ctx.arc(tip.x * w, tip.y * h, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
}
