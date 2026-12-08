import { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createEngine, type Engine, type FrameMotion, type FrameRect, type Take } from './engine/createEngine.ts'
import { createDefaultParams, type Params } from './params.ts'
import { NARROW_QUERY, aspectRatio, useSettings } from './settings.ts'
import { download, stamp } from './lib/download.ts'
import { fieldEase } from './lib/easing.ts'
import { LoopProbe, exportDimensions, exportFrames, exportMp4, exportPng, type ExportSize } from './lib/exporters.ts'
import { useExport } from './exportState.ts'
import { RecordingPill, RenderOverlay } from './ui/ExportOverlays.tsx'
import { Panel } from './ui/Panel.tsx'
import { DESKTOP_QUERY, useHands } from './hands/handsState.ts'

export type Actions = {
  toggleFullscreen: () => void
  /** Start recording a take (the picture now, then every gesture and setting). */
  /** Record (motion formats): the take exports itself when the recording ends. */
  startRecording: () => void
  /** End the recording now; the take then exports in the chosen format. */
  stopRecording: () => void
  /** Drop the recorded take; exports go back to clips. */
  discardTake: () => void
  /** Export with the current settings: a PNG of now, or the last take as MP4 or frames. */
  runExport: () => Promise<void>
  cancelExport: () => void
  /** Pixel size an export would have, for the label under Size. */
  dimensions: (size: ExportSize) => { width: number; height: number } | null
}

/**
 * The longest a loop may run to settle before its first frame. Ripples calm in seconds,
 * but painted tiles remember for longer, so the export runs whole loops until one ends
 * where the last began (usually one to three), then renders one: it opens mid-motion and
 * its last frame leads straight into its first.
 */
const LOOP_SETTLE_MAX = 150

/** The camera layer, loaded the first time Hands › Camera is switched on (it brings the hand-tracking runtime). */
const HandsLayer = lazy(() => import('./hands/HandsLayer.tsx'))

/** Room left around a fixed-ratio canvas so its edge reads against the surround. */
const FRAME_MARGIN = 28

export default function App({ hands = false }: { hands?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const paramsRef = useRef<Params>(createDefaultParams())
  const [bootError, setBootError] = useState<string | null>(null)
  const aspect = useSettings((s) => s.aspect)
  const panelOpen = useSettings((s) => s.panelOpen)
  const panelInstant = useSettings((s) => s.panelInstant)
  const viewport = useViewport()
  const handsOn = useHands((s) => s.on)

  // /hands opens with the camera switched on (on a computer; phones have no Hands section).
  useEffect(() => {
    if (hands && window.matchMedia(DESKTOP_QUERY).matches) useHands.getState().set({ on: true })
  }, [hands])

  // Settings flow into the params object the engine reads every frame.
  useEffect(() => {
    const apply = (s: ReturnType<typeof useSettings.getState>) => {
      const p = paramsRef.current
      p.auto = s.auto
      p.cursors = s.cursors
      p.reveal = s.brush / 100
      p.noiseSeed = s.seed
      p.tileSize = s.tileSize
      p.gap = s.gap
      p.palette = 'custom'
      p.customColors = s.colors
      p.content = s.characters === 'custom' ? 'tokens' : 'numbers'
      p.tokens = s.tokens
      p.effects = s.effects
      p.loop = s.loop
      p.loopSeconds = s.loopSeconds
    }
    apply(useSettings.getState())
    return useSettings.subscribe(apply)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      engineRef.current = createEngine(canvas, paramsRef.current)
      useExport.setState({ ready: true })
    } catch (error) {
      // The canvas never started, so there is nothing to clean up.
      queueMicrotask(() => setBootError(error instanceof Error ? error.message : 'Could not start the graphics.'))
      return
    }
    return () => {
      engineRef.current?.dispose()
      engineRef.current = null
    }
  }, [])

  // The frame: where the piece shows. The canvas never resizes for the panel or the
  // ratio; the frame eases instead, so the picture never stretches or jumps.
  const prev = useRef({ aspect, panelOpen, first: true })
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    const ratio = aspectRatio(aspect)
    const rect = frameRect(viewport, panelOpen, ratio)
    let motion: FrameMotion | undefined
    const was = prev.current
    // Both use the Field easing (src/lib/easing.ts): a surge, then a long glide.
    if (!was.first && was.aspect !== aspect) {
      motion = { duration: 320, ease: fieldEase }
    } else if (!was.first && was.panelOpen !== panelOpen && !panelInstant) {
      // In step with the panel's slide: same curve, same timing (panel.css).
      motion = { duration: panelOpen ? 240 : 200, ease: fieldEase }
    }
    prev.current = { aspect, panelOpen, first: false }
    engine.setFrame(rect, ratio != null, motion)
    useExport.setState((x) => ({ frameTick: x.frameTick + 1 }))
  }, [aspect, panelOpen, panelInstant, viewport])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null
      if (el?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'f' || event.key === 'F') void toggleFullscreen()
      if (event.key === 'h' || event.key === 'H') useSettings.getState().togglePanel(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const takeRef = useRef<Take | null>(null)
  const recordTimer = useRef<number | undefined>(undefined)
  const abortRef = useRef<AbortController | null>(null)

  const actions: Actions = {
    toggleFullscreen: () => void toggleFullscreen(),
    startRecording: () => {
      const engine = engineRef.current
      if (!engine || useExport.getState().progress != null) return
      engine.startTake()
      // A set length counts down and stops the recording itself; 0 runs until Stop.
      const limit = useSettings.getState().clipSeconds || null
      useExport.setState({ recordingSince: performance.now(), recordLimit: limit, message: null })
      window.clearTimeout(recordTimer.current)
      if (limit) recordTimer.current = window.setTimeout(() => actions.stopRecording(), limit * 1000)
    },
    stopRecording: () => {
      const engine = engineRef.current
      if (!engine) return
      window.clearTimeout(recordTimer.current)
      const take = engine.stopTake(useExport.getState().recordLimit ?? undefined)
      useExport.setState({ recordingSince: null, recordLimit: null })
      if (!take) return
      if (takeRef.current) engine.disposeTake(takeRef.current)
      takeRef.current = take
      useExport.setState({ takeSeconds: take.duration })
      // Recording was the first half of the export: now render the take.
      void actions.runExport()
    },
    discardTake: () => {
      const engine = engineRef.current
      if (engine && takeRef.current) engine.disposeTake(takeRef.current)
      takeRef.current = null
      useExport.setState({ takeSeconds: null })
    },
    runExport: async () => {
      const engine = engineRef.current
      if (!engine || useExport.getState().progress != null) return
      if (useExport.getState().recordingSince != null) actions.stopRecording()
      const s = useSettings.getState()
      const ac = new AbortController()
      abortRef.current = ac
      const label = s.exportFormat === 'png' ? 'PNG' : s.exportFormat === 'mp4' ? 'MP4' : 'frames'
      // Loop: no recording needed. The cursors are what repeats, so the export renders
      // one cycle of them from now, after a warm-up, and checks the seam as it goes.
      const looping = s.loop && s.auto && s.exportFormat !== 'png'
      useExport.setState({ progress: 0, label: looping ? `${label} loop` : label, message: null })
      const probe = looping ? new LoopProbe(engine) : undefined
      const job = {
        signal: ac.signal,
        onProgress: (p: number) => useExport.setState({ progress: p }),
        settleSeconds: looping ? LOOP_SETTLE_MAX : 0,
        probe,
      }
      let note = 'Saved'
      try {
        let blob: Blob
        let ext: string
        if (s.exportFormat === 'png') {
          blob = await exportPng(engine, s.exportSize, job)
          ext = 'png'
        } else if (looping) {
          const take = engine.clipTake(s.loopSeconds)
          try {
            blob = s.exportFormat === 'mp4' ? await exportMp4(engine, take, s.exportSize, s.exportFps, job) : await exportFrames(engine, take, s.exportSize, s.exportFps, job)
          } finally {
            engine.disposeTake(take)
          }
          ext = s.exportFormat === 'mp4' ? 'mp4' : 'zip'
          note = loopNote(probe)
        } else {
          const take = takeRef.current
          if (!take) throw new Error('Record a take first.')
          if (s.exportFormat === 'mp4') {
            blob = await exportMp4(engine, take, s.exportSize, s.exportFps, job)
            ext = 'mp4'
          } else {
            blob = await exportFrames(engine, take, s.exportSize, s.exportFps, job)
            ext = 'zip'
          }
        }
        download(blob, `field-${stamp()}.${ext}`)
        useExport.setState({ message: note })
      } catch (error) {
        const cancelled = error instanceof DOMException && error.name === 'AbortError'
        useExport.setState({ message: cancelled ? 'Cancelled' : error instanceof Error ? error.message : 'Export failed.' })
      } finally {
        abortRef.current = null
        useExport.setState({ progress: null })
        window.setTimeout(() => useExport.setState({ message: null }), note === 'Saved' ? 2600 : 6000)
      }
    },
    cancelExport: () => abortRef.current?.abort(),
    dimensions: (size) => (engineRef.current ? exportDimensions(engineRef.current, size) : null),
  }

  if (bootError) {
    return (
      <div className="boot-error">
        <p>{bootError}</p>
      </div>
    )
  }

  return (
    <div className="app" data-panel={panelOpen ? 'open' : 'closed'} data-layout={viewport.narrow ? 'phone' : 'desk'}>
      <canvas ref={canvasRef} className="gl" />
      <Panel actions={actions} />
      <RecordingPill onStop={actions.stopRecording} />
      <RenderOverlay onCancel={actions.cancelExport} />
      {handsOn && !viewport.narrow && (
        <Suspense fallback={null}>
          <HandsLayer engineRef={engineRef} frame={frameRect(viewport, panelOpen, aspectRatio(aspect))} />
        </Suspense>
      )}
    </div>
  )
}

/** What the probe found: a seamless loop, or which part to look at. */
function loopNote(probe: LoopProbe | undefined): string {
  if (!probe) return 'Saved'
  console.info(
    `Loop export: settled after ${probe.settleSeconds.toFixed(1)} s (${probe.converged ? 'came round' : 'did not come round'}), seam ${probe.seam.toFixed(2)}× a normal frame, sparsest frame ${(probe.minCoverage * 100).toFixed(0)}% lit`,
  )
  const clean = probe.converged && probe.seam <= 1.3
  const parts = [clean ? 'Saved: seamless loop' : `Saved, but the seam may show (${probe.seam.toFixed(1)}× a normal frame)`]
  if (probe.minCoverage < 0.08) parts.push('Some moments get sparse: try more cursors or a bigger brush.')
  return parts.join('. ')
}

type Viewport = { width: number; height: number; narrow: boolean }

/** Must match --panel-w in panel.css. */
const PANEL_W = 282

/** The region left of the panel (or above the sheet), then Fit or a centred ratio box. */
function frameRect(vp: Viewport, panelOpen: boolean, ratio: number | null): FrameRect {
  // Phones: the frame has the whole screen; the corner menu floats over it.
  const rw = vp.narrow || !panelOpen ? vp.width : vp.width - PANEL_W
  const rh = vp.height
  if (!ratio) return { left: 0, top: 0, width: rw, height: rh }
  const aw = Math.max(2, rw - FRAME_MARGIN * 2)
  const ah = Math.max(2, rh - FRAME_MARGIN * 2)
  const width = Math.min(aw, ah * ratio)
  const height = width / ratio
  return { left: (rw - width) / 2, top: (rh - height) / 2, width, height }
}

function useViewport(): Viewport {
  const key = useSyncExternalStore(
    (notify) => {
      window.addEventListener('resize', notify)
      return () => window.removeEventListener('resize', notify)
    },
    () => `${window.innerWidth}x${window.innerHeight}x${window.matchMedia(NARROW_QUERY).matches ? 1 : 0}`,
  )
  const [width, height, narrow] = key.split('x').map(Number)
  return useMemo(() => ({ width, height, narrow: narrow === 1 }), [width, height, narrow])
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    // Some frames and browsers refuse fullscreen; the page keeps working.
  }
}
