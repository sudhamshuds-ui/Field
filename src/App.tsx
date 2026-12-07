import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createEngine, type Engine } from './engine/createEngine.ts'
import { createDefaultParams, type Params } from './params.ts'
import { aspectRatio, useSettings } from './settings.ts'
import { download, stamp } from './lib/download.ts'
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
  const regionRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const paramsRef = useRef<Params>(createDefaultParams())
  const [bootError, setBootError] = useState<string | null>(null)
  const aspect = useSettings((s) => s.aspect)
  const panelOpen = useSettings((s) => s.panelOpen)
  const region = useElementSize(regionRef)
  const ratio = aspectRatio(aspect)
  const box = canvasBox(region, ratio)

  // Settings flow into the params object the engine reads every frame.
  useEffect(() => {
    const apply = (s: ReturnType<typeof useSettings.getState>) => {
      const p = paramsRef.current
      p.auto = s.auto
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
      const canvas = canvasRef.current
      if (!engine || !canvas) throw new Error('Not ready')
      const blob = await engine.snapshot(canvas.width, canvas.height)
      download(blob, `field-${stamp()}.png`)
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
    <div className="app" data-panel={panelOpen ? 'open' : 'closed'}>
      <div ref={regionRef} className="region" data-framed={ratio ? '' : undefined}>
        <canvas
          ref={canvasRef}
          className="gl"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        />
      </div>
      <Panel actions={actions} />
    </div>
  )
}

/** Fit fills the region; a fixed ratio is the largest such box inside a margin, centred. */
function canvasBox(region: { width: number; height: number }, ratio: number | null) {
  const { width: rw, height: rh } = region
  if (!ratio) return { left: 0, top: 0, width: rw, height: rh }
  const aw = Math.max(2, rw - FRAME_MARGIN * 2)
  const ah = Math.max(2, rh - FRAME_MARGIN * 2)
  const width = Math.min(aw, ah * ratio)
  const height = width / ratio
  return { left: (rw - width) / 2, top: (rh - height) / 2, width, height }
}

function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () =>
      setSize((s) =>
        s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight },
      )
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [ref])
  return size
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    // Some frames and browsers refuse fullscreen; the page keeps working.
  }
}
