import { clock, useElapsed, useExport } from '../exportState.ts'


/** While recording: a pill in the top-left with the time and Stop, visible with the panel closed. */
export function RecordingPill({ onStop }: { onStop: () => void }) {
  const since = useExport((s) => s.recordingSince)
  const limit = useExport((s) => s.recordLimit)
  const elapsed = useElapsed(since)
  if (since == null) return null
  // A set length counts down to 0:00; otherwise the time counts up.
  const shown = limit ? clock(Math.ceil(Math.max(0, limit - elapsed))) : clock(elapsed)
  return (
    <div className="rec-pill" data-ui role="status" aria-live="polite">
      <span className="rec-dot" aria-hidden="true" />
      <span className="rec-time">{shown}</span>
      <button type="button" className="rec-stop" onClick={onStop}>
        Stop
      </button>
    </div>
  )
}

/** While an export renders: a screen over everything with progress and Cancel. After: a toast. */
export function RenderOverlay({ onCancel }: { onCancel: () => void }) {
  const progress = useExport((s) => s.progress)
  const label = useExport((s) => s.label)
  const message = useExport((s) => s.message)
  return (
    <>
      {progress != null && (
        <div className="render-overlay" data-ui role="dialog" aria-modal="true" aria-label={`Rendering ${label}`}>
          <div className="render-card">
            <div className="render-row">
              <span>Rendering {label}</span>
              <span className="render-pct">{Math.round(progress * 100)}%</span>
            </div>
            <div className="render-bar">
              <span style={{ transform: `scaleX(${progress})` }} />
            </div>
            <button type="button" className="p-btn p-wide" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {progress == null && message && (
        <div className="toast" data-ui role="status">
          {message}
        </div>
      )}
    </>
  )
}
