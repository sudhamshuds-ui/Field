import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createEngine, type Engine, type FrameMotion, type FrameRect } from './engine/createEngine.ts'
import { createDefaultParams, type Params } from './params.ts'
import { NARROW_QUERY, aspectRatio, useSettings } from './settings.ts'
import { download, stamp } from './lib/download.ts'
import { fieldEase } from './lib/easing.ts'
import { Panel } from './ui/Panel.tsx'

export type Actions = {
  /** Resolves once the file has been handed to the browser. */
  savePng: () => Promise<void>
  toggleFullscreen: () => void
}

/** Room left around a fixed-ratio canvas so its edge reads against the surround. */
const FRAME_MARGIN = 28

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const paramsRef = useRef<Params>(createDefaultParams())
  const [bootError, setBootError] = useState<string | null>(null)
  const aspect = useSettings((s) => s.aspect)
  const panelOpen = useSettings((s) => s.panelOpen)
  const panelInstant = useSettings((s) => s.panelInstant)
  const viewport = useViewport()
  const tabBarH = useSettings((s) => s.tabBarH)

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
    }
    apply(useSettings.getState())
    return useSettings.subscribe(apply)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      engineRef.current = createEngine(canvas, paramsRef.current)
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
    const rect = frameRect(viewport, panelOpen, tabBarH, ratio)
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
  }, [aspect, panelOpen, panelInstant, viewport, tabBarH])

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

  const actions: Actions = {
    savePng: async () => {
      const engine = engineRef.current
      if (!engine) throw new Error('Not ready')
      download(await engine.snapshotFrame(), `field-${stamp()}.png`)
    },
    toggleFullscreen: () => void toggleFullscreen(),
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
    </div>
  )
}

type Viewport = { width: number; height: number; narrow: boolean }

/** Must match --panel-w in panel.css. */
const PANEL_W = 282

/** The region left of the panel (or above the sheet), then Fit or a centred ratio box. */
function frameRect(vp: Viewport, panelOpen: boolean, tabBarH: number, ratio: number | null): FrameRect {
  // Phones: Fit fills the whole screen and the floating bar sits over it, like
  // Instagram's feed under its bar. A fixed ratio sits above the bar, so its edges show.
  const rw = vp.narrow || !panelOpen ? vp.width : vp.width - PANEL_W
  const rh = vp.narrow && ratio ? vp.height - tabBarH : vp.height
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
