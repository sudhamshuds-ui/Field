import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createEngine, type Engine } from './engine/createEngine.ts'
import { createDefaultParams, type Params } from './params.ts'
import { aspectRatio, useSettings, type PanelKind } from './settings.ts'
import { download, stamp } from './lib/download.ts'
import { BasePanel } from './ui/BasePanel.tsx'
import { LevaPanel } from './ui/LevaPanel.tsx'

export type Actions = {
  savePng: () => void
  toggleFullscreen: () => void
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const paramsRef = useRef<Params>(createDefaultParams())
  const [bootError, setBootError] = useState<string | null>(null)
  const panel = usePanelKind()
  const aspect = useSettings((s) => s.aspect)
  const box = useCanvasBox(aspectRatio(aspect))

  // Settings flow into the params object the engine reads every frame.
  useEffect(() => {
    const apply = (s: ReturnType<typeof useSettings.getState>) => {
      const p = paramsRef.current
      p.auto = s.auto
      p.noiseSeed = s.seed
      p.tileSize = s.tileSize
      p.gap = s.gap
      p.palette = s.palette
      p.customColors = s.customColors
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
    savePng: () => {
      const engine = engineRef.current
      const canvas = canvasRef.current
      if (!engine || !canvas) return
      void engine.snapshot(canvas.width, canvas.height).then((blob) => download(blob, `field-${stamp()}.png`))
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
    <div className="stage">
      <canvas
        ref={canvasRef}
        className="gl"
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      />
      {panel === 'base' ? <BasePanel actions={actions} /> : <LevaPanel actions={actions} />}
      <PanelSwitch current={panel} />
    </div>
  )
}

/** Which panel to show, from the URL hash: #leva, otherwise Base UI. */
function usePanelKind(): PanelKind {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener('hashchange', notify)
      return () => window.removeEventListener('hashchange', notify)
    },
    () => (location.hash === '#leva' ? 'leva' : 'base'),
  )
}

function PanelSwitch({ current }: { current: PanelKind }) {
  const choose = (kind: PanelKind) => {
    location.hash = kind === 'leva' ? 'leva' : 'base-ui'
  }
  return (
    <div className="panel-switch" data-ui role="group" aria-label="Panel style">
      <span>Panel</span>
      <button type="button" aria-pressed={current === 'base'} onClick={() => choose('base')}>
        Base UI
      </button>
      <button type="button" aria-pressed={current === 'leva'} onClick={() => choose('leva')}>
        Leva
      </button>
    </div>
  )
}

/** The canvas fills the window, or the largest box of the chosen ratio, centred. */
function useCanvasBox(ratio: number | null) {
  const size = useSyncExternalStore(
    (notify) => {
      window.addEventListener('resize', notify)
      return () => window.removeEventListener('resize', notify)
    },
    () => `${window.innerWidth}x${window.innerHeight}`,
  )
  const [vw, vh] = size.split('x').map(Number)
  if (!ratio) return { left: 0, top: 0, width: vw, height: vh }
  const width = Math.min(vw, vh * ratio)
  const height = width / ratio
  return { left: (vw - width) / 2, top: (vh - height) / 2, width, height }
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    // Some frames and browsers refuse fullscreen; the page keeps working.
  }
}
