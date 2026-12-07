import { useEffect, useRef, useState } from 'react'
import { Slider } from '@base-ui/react/slider'
import { normalizeHex } from '../settings.ts'

/** A Figma-style picker: saturation and brightness square, hue slider, eyedropper, hex. */

type Hsv = { h: number; s: number; v: number }

function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  const to = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${to(f(5))}${to(f(3))}${to(f(1))}`
}

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }

export function ColorPicker(props: { value: string; onChange: (hex: string) => void }) {
  // Hue is kept separately so it survives greys and black, where it can't be read back.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(props.value))
  const [draft, setDraft] = useState(props.value.slice(1).toUpperCase())
  const [bad, setBad] = useState(false)
  const last = useRef(props.value)

  // Follow outside changes (another swatch's editor, a preset) without fighting the drag.
  useEffect(() => {
    if (props.value === last.current) return
    last.current = props.value
    const next = hexToHsv(props.value)
    setHsv((cur) => (next.s === 0 || next.v === 0 ? { ...next, h: cur.h } : next))
    setDraft(props.value.slice(1).toUpperCase())
  }, [props.value])

  const emit = (next: Hsv) => {
    setHsv(next)
    const hex = hsvToHex(next)
    last.current = hex
    setDraft(hex.slice(1).toUpperCase())
    setBad(false)
    props.onChange(hex)
  }

  const commitDraft = () => {
    const hex = normalizeHex(draft)
    if (!hex) {
      setBad(true)
      return
    }
    const next = hexToHsv(hex)
    emit(next.s === 0 || next.v === 0 ? { ...next, h: hsv.h } : next)
  }

  const eyeDropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper

  return (
    <div className="cp">
      <SvSquare hsv={hsv} onChange={emit} />
      <div className="cp-row">
        {eyeDropper && (
          <button
            type="button"
            className="cp-icon"
            aria-label="Pick a colour from the screen"
            onClick={() =>
              void new eyeDropper()
                .open()
                .then((r) => {
                  const hex = normalizeHex(r.sRGBHex)
                  if (hex) emit(hexToHsv(hex))
                })
                .catch(() => {})
            }
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M10.6 2.2a1.9 1.9 0 0 1 2.7 2.7l-1.4 1.4.7.7-1 1-.7-.7-5 5-2.3.6.6-2.3 5-5-.7-.7 1-1 .7.7z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <Slider.Root
          className="cp-hue"
          value={hsv.h}
          min={0}
          max={360}
          step={1}
          onValueChange={(h) => emit({ ...hsv, h: h as number })}
          aria-label="Hue"
        >
          <Slider.Control className="cp-hue-control">
            <Slider.Track className="cp-hue-track">
              <Slider.Thumb className="cp-hue-thumb" style={{ background: hsvToHex({ h: hsv.h, s: 1, v: 1 }) }} />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
      </div>
      <div className="cp-row">
        <span className="cp-format">Hex</span>
        <input
          className="cp-hex"
          value={draft}
          spellCheck={false}
          maxLength={7}
          aria-label="Hex code"
          aria-invalid={bad || undefined}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => e.key === 'Enter' && commitDraft()}
        />
      </div>
    </div>
  )
}

/** Saturation across, brightness up. Tracks the pointer 1:1, keyboard arrows nudge. */
function SvSquare(props: { hsv: Hsv; onChange: (hsv: Hsv) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const { h, s, v } = props.hsv

  const at = (clientX: number, clientY: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const ns = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
    const nv = Math.min(1, Math.max(0, 1 - (clientY - r.top) / r.height))
    props.onChange({ h, s: ns, v: nv })
  }

  return (
    <div
      ref={ref}
      className="cp-sv"
      style={{ background: hsvToHex({ h, s: 1, v: 1 }) }}
      role="slider"
      tabIndex={0}
      aria-label="Saturation and brightness"
      aria-valuetext={`Saturation ${Math.round(s * 100)}%, brightness ${Math.round(v * 100)}%`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        at(e.clientX, e.clientY)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e.clientX, e.clientY)
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.01
        const d: Record<string, [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, step],
          ArrowDown: [0, -step],
        }
        const m = d[e.key]
        if (!m) return
        e.preventDefault()
        props.onChange({ h, s: Math.min(1, Math.max(0, s + m[0])), v: Math.min(1, Math.max(0, v + m[1])) })
      }}
    >
      <div className="cp-sv-white" />
      <div className="cp-sv-black" />
      <div className="cp-sv-handle" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%` }} />
    </div>
  )
}
