import { useEffect, useRef, useState } from 'react'
import { createEngine } from './engine/createEngine.ts'
import { createDefaultParams } from './params.ts'

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [bootError, setBootError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'f' || event.key === 'F') void toggleFullscreen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let engine: ReturnType<typeof createEngine>
    try {
      engine = createEngine(canvas, createDefaultParams())
    } catch (error) {
      setBootError(error instanceof Error ? error.message : 'Could not start the graphics.')
      return
    }
    return () => engine.dispose()
  }, [])

  if (bootError) {
    return (
      <div className="boot-error">
        <p>{bootError}</p>
      </div>
    )
  }

  return (
    <div className="stage">
      <canvas ref={canvasRef} className="gl" />
    </div>
  )
}

async function toggleFullscreen() {
  if (document.fullscreenElement) {
    await document.exitFullscreen()
    return
  }
  await document.documentElement.requestFullscreen()
}
