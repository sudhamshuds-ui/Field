import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Engine, FrameRect } from '../engine/createEngine.ts'
import { Brushes, DEFAULT_REACH, reachBox, type BrushView, type Reach } from './brushes.ts'
import { CameraError, HandTracker, type Point, type TrackerFrame } from './tracker.ts'
import './hands.css'

type Status = 'intro' | 'starting' | 'running' | 'error'

/** Calibrating: which corner is next, and where the first one was. */
type Calibration = { step: 'tl' | 'br'; first: Point | null; note: string | null }

const REACH_KEY = 'field-hands-reach'
const PREVIEW_KEY = 'field-hands-preview'

/** The bones of a hand, for the preview (MediaPipe's landmark order). */
const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]

const PREVIEW_W = 232

/**
 * The /hands page's camera layer: asks for the camera, tracks up to two hands, and feeds
 * each as a brush into the engine (painting, ripples and recording work as with a mouse).
 * Shows a dot where each fingertip points, and a small mirrored preview with the reach
 * box, so you can see what the camera sees.
 */
export default function HandsLayer({ engineRef, frame }: { engineRef: RefObject<Engine | null>; frame: FrameRect }) {
  const desktop = useDesktop()
  const [status, setStatus] = useState<Status>('intro')
  const [error, setError] = useState<string | null>(null)
  const [handCount, setHandCount] = useState(0)
  const [preview, setPreview] = useState(() => localStorage.getItem(PREVIEW_KEY) !== 'off')
  const [reach, setReach] = useState<Reach>(loadReach)
  const [calib, setCalib] = useState<Calibration | null>(null)

  // The per-frame loop and the tracker read these; kept in step after each render.
  const frameRef = useRef(frame)
  const reachRef = useRef(reach)
  const calibRef = useRef<Calibration | null>(null)
  useLayoutEffect(() => {
    frameRef.current = frame
    reachRef.current = reach
    calibRef.current = calib
  })
  const trackerRef = useRef<HandTracker | null>(null)
  const brushesRef = useRef<Brushes | null>(null)
  const lastFrame = useRef<TrackerFrame | null>(null)
  const dotsRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    localStorage.setItem(REACH_KEY, JSON.stringify(reach))
  }, [reach])
  useEffect(() => {
    localStorage.setItem(PREVIEW_KEY, preview ? 'on' : 'off')
  }, [preview])

  const stop = () => {
    trackerRef.current?.stop()
    trackerRef.current = null
    brushesRef.current?.clear()
    brushesRef.current = null
    lastFrame.current = null
    setCalib(null)
    setHandCount(0)
  }

  const start = async () => {
    stop()
    setStatus('starting')
    setError(null)
    const brushes = new Brushes(
      (id, at) => engineRef.current?.feedExtra(id, at),
      () => {
        const video = tracker.video
        return {
          frameW: frameRef.current.width,
          frameH: frameRef.current.height,
          videoAspect: video.videoWidth > 0 ? video.videoWidth / Math.max(1, video.videoHeight) : 4 / 3,
          reach: reachRef.current,
        }
      },
    )
    const tracker = new HandTracker((f) => {
      lastFrame.current = f
      brushes.see(f)
    })
    trackerRef.current = tracker
    brushesRef.current = brushes
    try {
      await tracker.start()
      if (trackerRef.current !== tracker) return
      setStatus('running')
    } catch (e) {
      if (trackerRef.current !== tracker) return
      stop()
      setError(e instanceof CameraError ? e.message : 'The camera could not start.')
      setStatus('error')
    }
  }

  // Leaving the page turns the camera off.
  useEffect(() => () => stop(), [])

  // Calibrating: brushes follow your hand but never paint; each pinch sets a corner.
  useEffect(() => {
    const brushes = brushesRef.current
    if (!brushes) return
    brushes.paused = calib != null
    brushes.onPinch = calib
      ? (raw) => {
          const c = calibRef.current
          if (!c) return
          if (c.step === 'tl') {
            setCalib({ step: 'br', first: raw, note: null })
            return
          }
          const a = c.first ?? raw
          const w = Math.abs(raw.x - a.x)
          const h = Math.abs(raw.y - a.y)
          if (w < 0.12 || h < 0.12) {
            setCalib({ step: 'tl', first: null, note: 'Those were too close together. Reach a little further and try again.' })
            return
          }
          setReach({ cx: (raw.x + a.x) / 2, cy: (raw.y + a.y) / 2, w, h })
          setCalib(null)
        }
      : null
  }, [calib, status])

  // Every screen frame: move the brushes, draw the fingertip dots and the preview.
  useEffect(() => {
    if (status !== 'running') return
    let raf = 0
    let shownCount = -1
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const brushes = brushesRef.current
      if (!brushes) return
      const views = brushes.tick(now)
      if (views.length !== shownCount) {
        shownCount = views.length
        setHandCount(views.length)
      }
      drawDots(dotsRef.current, views, frameRef.current, calibRef.current, now)
      const tracker = trackerRef.current
      if (tracker && previewRef.current) drawPreview(previewRef.current, tracker.video, lastFrame.current, reachRef.current, frameRef.current)
    }
    raf = requestAnimationFrame(draw)
    const dots = dotsRef.current
    return () => {
      cancelAnimationFrame(raf)
      clearCanvas(dots)
    }
  }, [status])

  // Keep the dot layer at the window's size and resolution.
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

  const reachLabel = reach.h != null ? 'Calibrated' : 'Reach'
  const centre = { left: frame.left + frame.width / 2, top: frame.top + frame.height / 2 }

  return (
    <>
      <canvas ref={dotsRef} className="hands-dots" aria-hidden="true" />

      {status !== 'running' && (
        <div className="hands-intro" data-ui style={centre}>
          <h1 className="hands-title">Paint with your hands</h1>
          {!desktop ? (
            <>
              <p>Hands needs a computer with a camera. Open this page on a Mac or PC.</p>
              <a className="p-btn hands-btn" href="/">
                Use touch instead
              </a>
            </>
          ) : (
            <>
              <ul className="hands-how">
                <li>
                  <b>Point</b> and move to paint.
                </li>
                <li>
                  <b>Pinch</b> to send a ripple.
                </li>
                <li>
                  <b>Make a fist</b> to lift the brush.
                </li>
                <li>Two hands paint two strokes.</li>
              </ul>
              <p className="hands-note">The camera picture stays on this computer. It is never recorded or uploaded.</p>
              {error && (
                <p className="hands-error" role="alert">
                  {error}
                </p>
              )}
              <button type="button" className="p-btn p-primary hands-btn" disabled={status === 'starting'} onClick={() => void start()}>
                {status === 'starting' ? 'Starting camera…' : error ? 'Try again' : 'Turn on camera'}
              </button>
              <a className="hands-link" href="/">
                Use the mouse instead
              </a>
            </>
          )}
        </div>
      )}

      {status === 'running' && (
        <div className="hands-card" data-ui data-preview={preview ? 'on' : 'off'}>
          <div className="hands-row">
            <span className="hands-status" role="status">
              <span className="hands-led" data-on={handCount > 0} aria-hidden="true" />
              {handCount === 0 ? 'Show a hand' : handCount === 1 ? '1 hand' : '2 hands'}
            </span>
            <button type="button" className="p-ghost" onClick={() => setPreview((p) => !p)} aria-pressed={preview}>
              {preview ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              className="p-ghost"
              onClick={() => {
                stop()
                setStatus('intro')
              }}
            >
              Camera off
            </button>
          </div>
          {preview && (
            <>
              <canvas ref={previewRef} className="hands-preview" />
              <label className="hands-reach">
                <span>{reachLabel}</span>
                <input
                  type="range"
                  min={0.3}
                  max={0.95}
                  step={0.01}
                  value={reach.w}
                  aria-label="How far your hand moves to cross the picture"
                  onChange={(e) => {
                    const w = Number(e.target.value)
                    setReach((r) => ({ ...r, w, h: r.h != null ? r.h * (w / r.w) : null }))
                  }}
                />
              </label>
              <div className="hands-row">
                <button type="button" className="p-btn" onClick={() => setCalib({ step: 'tl', first: null, note: null })}>
                  Calibrate
                </button>
                <button type="button" className="p-btn" onClick={() => setReach(DEFAULT_REACH)} disabled={sameReach(reach, DEFAULT_REACH)}>
                  Reset
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {calib && (
        <div className="hands-calib" data-ui style={{ left: centre.left, top: frame.top + frame.height * 0.32 }} role="dialog" aria-label="Calibrate">
          <p className="hands-calib-step">{calib.step === 'tl' ? '1 of 2' : '2 of 2'}</p>
          <p>
            Point where the <b>{calib.step === 'tl' ? 'top-left' : 'bottom-right'}</b> corner should be, comfortably, then pinch.
          </p>
          {calib.note && <p className="hands-error">{calib.note}</p>}
          <button type="button" className="p-btn" onClick={() => setCalib(null)}>
            Cancel
          </button>
        </div>
      )}
    </>
  )
}

/** A computer: a fine pointer (mouse or trackpad) and a screen wider than a phone's. */
function useDesktop() {
  const [desktop] = useState(() => window.matchMedia('(pointer: fine)').matches && window.innerWidth >= 900)
  return desktop
}

function loadReach(): Reach {
  try {
    const r = JSON.parse(localStorage.getItem(REACH_KEY) ?? 'null') as Reach | null
    if (r && [r.cx, r.cy, r.w].every((n) => typeof n === 'number' && Number.isFinite(n))) return { cx: r.cx, cy: r.cy, w: r.w, h: typeof r.h === 'number' ? r.h : null }
  } catch {
    // A bad saved value: start from the default.
  }
  return DEFAULT_REACH
}

function sameReach(a: Reach, b: Reach) {
  return a.cx === b.cx && a.cy === b.cy && a.w === b.w && a.h === b.h
}

function clearCanvas(canvas: HTMLCanvasElement | null) {
  canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
}

/** A soft ring where each fingertip points: solid while painting, faint while lifted, a flash on a pinch. */
function drawDots(canvas: HTMLCanvasElement | null, views: BrushView[], frame: FrameRect, calib: Calibration | null, now: number) {
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  if (calib) {
    // The corner to point at, breathing gently.
    const inset = 28
    const x = calib.step === 'tl' ? frame.left + inset : frame.left + frame.width - inset
    const y = calib.step === 'tl' ? frame.top + inset : frame.top + frame.height - inset
    const pulse = 0.5 + 0.5 * Math.sin(now / 260)
    ctx.strokeStyle = `rgba(255,255,255,${0.45 + 0.4 * pulse})`
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(x, y, 14 + 4 * pulse, 0, Math.PI * 2)
    ctx.stroke()
  }

  for (const b of views) {
    const x = frame.left + b.u * frame.width
    const y = frame.top + b.v * frame.height
    const lifted = b.pose === 'lift' || calib != null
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
function drawPreview(canvas: HTMLCanvasElement, video: HTMLVideoElement, f: TrackerFrame | null, reach: Reach, frame: FrameRect) {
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
  ctx.fillStyle = 'rgba(8,8,12,0.45)'
  ctx.fillRect(0, 0, w, h)

  const box = reachBox({ frameW: frame.width, frameH: frame.height, videoAspect: vw / vh, reach })
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.strokeRect(box.x0 * w + 0.5, box.y0 * h + 0.5, box.w * w, box.h * h)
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
