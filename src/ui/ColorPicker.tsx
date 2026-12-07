import { useEffect, useRef, useState } from 'react'
import { Slider } from '@base-ui/react/slider'
import { Menu } from '@base-ui/react/menu'
import { normalizeHex } from '../settings.ts'

/**
 * A Figma-style picker: saturation and brightness square, hue and opacity sliders, an
 * eyedropper where the browser has one, and values as Hex, RGB, HSL or HSB plus opacity.
 * Colours travel as hex: "#rrggbb", or "#rrggbbaa" when not fully opaque.
 */

type Hsva = { h: number; s: number; v: number; a: number }
type Format = 'Hex' | 'RGB' | 'HSL' | 'HSB'
const FORMATS: Format[] = ['Hex', 'RGB', 'HSL', 'HSB']

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

function parse(hex: string): Hsva {
  const h8 = (normalizeHex(hex) ?? '#000000').slice(1)
  const n = parseInt(h8.slice(0, 6), 16)
  const a = h8.length === 8 ? parseInt(h8.slice(6), 16) / 255 : 1
  return { ...rgbToHsv(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255), a }
}

function rgbToHsv(r: number, g: number, b: number) {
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

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return [f(5), f(3), f(1)]
}

const hex2 = (x: number) =>
  Math.round(clamp(x, 0, 1) * 255)
    .toString(16)
    .padStart(2, '0')

function format(c: Hsva): string {
  const [r, g, b] = hsvToRgb(c.h, c.s, c.v)
  const base = `#${hex2(r)}${hex2(g)}${hex2(b)}`
  return c.a >= 0.999 ? base : base + hex2(c.a)
}

const opaque = (c: Hsva) => format({ ...c, a: 1 })

/** HSB to HSL, both with saturation and lightness 0..1. */
function hsvToHsl(h: number, s: number, v: number) {
  const l = v * (1 - s / 2)
  const sl = l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l)
  return { h, s: sl, l }
}

function hslToHsv(h: number, s: number, l: number) {
  const v = l + s * Math.min(l, 1 - l)
  return { h, s: v === 0 ? 0 : 2 * (1 - l / v), v }
}

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }

export function ColorPicker(props: { value: string; onChange: (hex: string) => void }) {
  // Hue and saturation are kept here so they survive greys and black, where the hex
  // alone can't say what they were.
  const [c, setC] = useState<Hsva>(() => parse(props.value))
  const [fmt, setFmt] = useState<Format>('Hex')
  const last = useRef(props.value)

  useEffect(() => {
    if (props.value === last.current) return
    last.current = props.value
    const next = parse(props.value)
    setC((cur) => (next.v === 0 ? { ...next, h: cur.h, s: cur.s } : next.s === 0 ? { ...next, h: cur.h } : next))
  }, [props.value])

  const emit = (next: Hsva) => {
    setC(next)
    const hex = format(next)
    last.current = hex
    props.onChange(hex)
  }

  const eyeDropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
  const solid = opaque(c)

  return (
    <div className="cp">
      <SvSquare c={c} onChange={emit} />

      <div className="cp-sliders">
        <div className="cp-tool">
          {eyeDropper && (
            <button
              type="button"
              className="cp-icon"
              aria-label="Pick a colour from the screen"
              onClick={() =>
                void new eyeDropper()
                  .open()
                  .then((r) => emit({ ...parse(r.sRGBHex), a: c.a }))
                  .catch(() => {})
              }
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M10.6 2.2a1.9 1.9 0 0 1 2.7 2.7l-1.4 1.4.7.7-1 1-.7-.7-5 5-2.3.6.6-2.3 5-5-.7-.7 1-1 .7.7z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </div>
        <div className="cp-tracks">
          <Track
            label="Hue"
            value={c.h}
            max={360}
            background="linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)"
            thumb={format({ h: c.h, s: 1, v: 1, a: 1 })}
            onChange={(h) => emit({ ...c, h })}
          />
          <Track
            label="Opacity"
            value={c.a * 100}
            max={100}
            checker
            background={`linear-gradient(90deg, transparent, ${solid})`}
            thumb={solid}
            onChange={(a) => emit({ ...c, a: a / 100 })}
          />
        </div>
      </div>

      <div className="cp-values">
        <Menu.Root>
          <Menu.Trigger className="cp-format">
            {fmt}
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="pop-layer" side="bottom" align="start" sideOffset={4}>
              <Menu.Popup className="pop p-menu cp-format-menu" data-ui>
                {FORMATS.map((f) => (
                  <Menu.Item key={f} className="p-menu-item" onClick={() => setFmt(f)}>
                    {f}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <div className="cp-fields">
          <Fields fmt={fmt} c={c} onChange={emit} />
          <span className="cp-divider" />
          <NumberBox
            label="Opacity"
            value={Math.round(c.a * 100)}
            max={100}
            suffix="%"
            onCommit={(a) => emit({ ...c, a: a / 100 })}
          />
        </div>
      </div>
    </div>
  )
}

function Fields(props: { fmt: Format; c: Hsva; onChange: (c: Hsva) => void }) {
  const { c, onChange } = props
  if (props.fmt === 'Hex') {
    return <HexBox value={opaque(c)} onCommit={(hex) => onChange({ ...parse(hex), a: c.a })} />
  }
  if (props.fmt === 'RGB') {
    const rgb = hsvToRgb(c.h, c.s, c.v).map((x) => Math.round(x * 255))
    const set = (i: number, x: number) => {
      const next = [...rgb]
      next[i] = x
      onChange({ ...rgbToHsv(next[0] / 255, next[1] / 255, next[2] / 255), a: c.a })
    }
    return (
      <>
        {(['R', 'G', 'B'] as const).map((k, i) => (
          <NumberBox key={k} label={k} value={rgb[i]} max={255} onCommit={(x) => set(i, x)} />
        ))}
      </>
    )
  }
  if (props.fmt === 'HSL') {
    const hsl = hsvToHsl(c.h, c.s, c.v)
    const vals = [Math.round(hsl.h), Math.round(hsl.s * 100), Math.round(hsl.l * 100)]
    const set = (i: number, x: number) => {
      const n = [...vals]
      n[i] = x
      onChange({ ...hslToHsv(n[0], n[1] / 100, n[2] / 100), a: c.a })
    }
    return (
      <>
        {(['H', 'S', 'L'] as const).map((k, i) => (
          <NumberBox key={k} label={k} value={vals[i]} max={i === 0 ? 360 : 100} onCommit={(x) => set(i, x)} />
        ))}
      </>
    )
  }
  const vals = [Math.round(c.h), Math.round(c.s * 100), Math.round(c.v * 100)]
  const set = (i: number, x: number) => {
    const n = [...vals]
    n[i] = x
    onChange({ h: n[0], s: n[1] / 100, v: n[2] / 100, a: c.a })
  }
  return (
    <>
      {(['H', 'S', 'B'] as const).map((k, i) => (
        <NumberBox key={k} label={k} value={vals[i]} max={i === 0 ? 360 : 100} onCommit={(x) => set(i, x)} />
      ))}
    </>
  )
}

/** A text box that edits freely and commits on Enter or blur; Escape restores. */
function useDraft(shown: string) {
  const [draft, setDraft] = useState<string | null>(null)
  return { text: draft ?? shown, setDraft, clear: () => setDraft(null) }
}

function HexBox(props: { value: string; onCommit: (hex: string) => void }) {
  const shown = props.value.slice(1, 7).toUpperCase()
  const d = useDraft(shown)
  const [bad, setBad] = useState(false)
  const commit = () => {
    const hex = normalizeHex(d.text)
    if (hex) {
      props.onCommit(hex.slice(0, 7))
      setBad(false)
      d.clear()
    } else {
      setBad(true)
    }
  }
  return (
    <input
      className="cp-input cp-hex"
      value={d.text}
      spellCheck={false}
      maxLength={7}
      aria-label="Hex"
      aria-invalid={bad || undefined}
      onChange={(e) => d.setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') {
          d.clear()
          setBad(false)
        }
      }}
    />
  )
}

function NumberBox(props: { label: string; value: number; max: number; suffix?: string; onCommit: (x: number) => void }) {
  const d = useDraft(String(props.value))
  const commit = (text = d.text) => {
    const x = Number.parseFloat(text)
    if (Number.isFinite(x)) props.onCommit(clamp(Math.round(x), 0, props.max))
    d.clear()
  }
  return (
    <label className="cp-num">
      <input
        className="cp-input"
        value={d.text}
        inputMode="numeric"
        aria-label={props.label}
        onChange={(e) => d.setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') d.clear()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1)
            commit(String(clamp(props.value + step, 0, props.max)))
          }
        }}
      />
      {props.suffix && <span className="cp-suffix">{props.suffix}</span>}
    </label>
  )
}

function Track(props: {
  label: string
  value: number
  max: number
  background: string
  thumb: string
  checker?: boolean
  onChange: (x: number) => void
}) {
  return (
    <Slider.Root
      className="cp-track"
      value={props.value}
      min={0}
      max={props.max}
      step={1}
      onValueChange={(x) => props.onChange(x as number)}
      aria-label={props.label}
    >
      <Slider.Control className="cp-track-control">
        <Slider.Track className="cp-track-rail" data-checker={props.checker || undefined}>
          <span className="cp-track-fill" style={{ background: props.background }} />
          <Slider.Thumb className="cp-track-thumb">
            <span style={{ background: props.thumb }} />
          </Slider.Thumb>
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  )
}

/** Saturation across, brightness up. Tracks the pointer 1:1; arrow keys nudge. */
function SvSquare(props: { c: Hsva; onChange: (c: Hsva) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const { c } = props

  const at = (clientX: number, clientY: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    props.onChange({ ...c, s: clamp((clientX - r.left) / r.width, 0, 1), v: clamp(1 - (clientY - r.top) / r.height, 0, 1) })
  }

  return (
    <div
      ref={ref}
      className="cp-sv"
      style={{ background: format({ h: c.h, s: 1, v: 1, a: 1 }) }}
      role="slider"
      tabIndex={0}
      aria-label="Saturation and brightness"
      aria-valuetext={`Saturation ${Math.round(c.s * 100)}%, brightness ${Math.round(c.v * 100)}%`}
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
        props.onChange({ ...c, s: clamp(c.s + m[0], 0, 1), v: clamp(c.v + m[1], 0, 1) })
      }}
    >
      <div className="cp-sv-white" />
      <div className="cp-sv-black" />
      <div className="cp-sv-handle" style={{ left: `${c.s * 100}%`, top: `${(1 - c.v) * 100}%`, background: opaque(c) }} />
    </div>
  )
}
