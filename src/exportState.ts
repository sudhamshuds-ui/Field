import { useEffect, useState } from 'react'
import { create } from 'zustand'

/** Recording and rendering status, shared by the panel, the phone menu and the overlays. */
type ExportState = {
  /** The engine exists (export sizes can be measured). */
  ready: boolean
  /** Bumped whenever the frame moves, so export sizes re-measure. */
  frameTick: number
  /** performance.now() when recording started, or null. */
  recordingSince: number | null
  /** Seconds the recording stops itself after (it counts down), or null to run until Stop. */
  recordLimit: number | null
  /** Length of the recorded take in seconds, or null when there is none. */
  takeSeconds: number | null
  /** 0..1 while an export renders, null otherwise. */
  progress: number | null
  /** What is rendering ("MP4", "Frames", "PNG"), for the overlay. */
  label: string
  /** A short message after an export ends: saved, cancelled, or what went wrong. */
  message: string | null
}

export const useExport = create<ExportState>(() => ({
  ready: false,
  frameTick: 0,
  recordingSince: null,
  recordLimit: null,
  takeSeconds: null,
  progress: null,
  label: '',
  message: null,
}))

/** "0:07", "1:23". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Seconds since a performance.now() stamp, ticking four times a second. */
export function useElapsed(since: number | null): number {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (since == null) return
    const id = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(id)
  }, [since])
  return since == null ? 0 : Math.max(0, (now - since) / 1000)
}
