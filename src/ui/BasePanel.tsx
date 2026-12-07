import { useState } from 'react'
import { Slider } from '@base-ui/react/slider'
import { Switch } from '@base-ui/react/switch'
import { NumberField } from '@base-ui/react/number-field'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { Toggle } from '@base-ui/react/toggle'
import { Popover } from '@base-ui/react/popover'
import { PALETTES, PALETTE_IDS } from '../params.ts'
import { ASPECTS, normalizeHex, randomSeed, useSettings } from '../settings.ts'
import type { Actions } from '../App.tsx'
import './panel.css'

const PALETTE_NAMES: Record<string, string> = {
  reference: 'Reference',
  iris: 'Iris',
  aurora: 'Aurora',
  prism: 'Prism',
  lagoon: 'Lagoon',
  heat: 'Heat',
  ember: 'Ember',
  custom: 'Custom',
}

function gradient(colors: string[]) {
  return `linear-gradient(90deg, ${colors.join(', ')})`
}

export function BasePanel({ actions }: { actions: Actions }) {
  const s = useSettings()
  const open = s.panelOpen

  return (
    <>
      <button
        type="button"
        className="bp-reopen"
        data-ui
        data-open={!open}
        data-instant={s.panelInstant || undefined}
        onClick={() => s.togglePanel(false)}
        aria-label="Show controls"
        tabIndex={open ? -1 : 0}
      >
        Controls
      </button>

      <aside
        className="bp"
        data-ui
        data-open={open}
        data-instant={s.panelInstant || undefined}
        aria-hidden={!open}
        inert={!open}
      >
        <header className="bp-head">
          <span className="bp-title">Field</span>
          <button type="button" className="bp-ghost" onClick={() => s.togglePanel(false)}>
            Hide <kbd>H</kbd>
          </button>
        </header>

        <section className="bp-section">
          <h2>Motion</h2>
          <div className="bp-row">
            <label className="bp-label" htmlFor="bp-auto">
              Auto
            </label>
            <Switch.Root id="bp-auto" className="bp-switch" checked={s.auto} onCheckedChange={(v) => s.set({ auto: v })}>
              <Switch.Thumb className="bp-switch-thumb" />
            </Switch.Root>
          </div>
          <div className="bp-row">
            <span className="bp-label">Seed</span>
            <div className="bp-inline">
              <NumberField.Root
                className="bp-num"
                value={s.seed}
                min={0}
                max={999}
                onValueChange={(v) => v != null && s.set({ seed: v })}
              >
                <NumberField.Group className="bp-num-group">
                  <NumberField.Decrement className="bp-num-btn" aria-label="Previous seed">
                    −
                  </NumberField.Decrement>
                  <NumberField.Input className="bp-num-input" aria-label="Seed" />
                  <NumberField.Increment className="bp-num-btn" aria-label="Next seed">
                    +
                  </NumberField.Increment>
                </NumberField.Group>
              </NumberField.Root>
              <button type="button" className="bp-btn" onClick={() => s.set({ seed: randomSeed() })}>
                Shuffle
              </button>
            </div>
          </div>
        </section>

        <section className="bp-section">
          <h2>Look</h2>
          <SliderRow label="Tile size" unit="px" min={8} max={40} step={1} value={s.tileSize} onChange={(v) => s.set({ tileSize: v })} />
          <SliderRow label="Spacing" unit="px" min={0} max={6} step={0.5} value={s.gap} onChange={(v) => s.set({ gap: v })} />

          <span className="bp-label bp-label-block">Colours</span>
          <div className="bp-swatches" role="radiogroup" aria-label="Palette">
            {[...PALETTE_IDS, 'custom' as const].map((id) => {
              const colors = id === 'custom' ? s.customColors : PALETTES[id]
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={s.palette === id}
                  className="bp-swatch"
                  onClick={() => s.set({ palette: id })}
                >
                  <span className="bp-swatch-chip" style={{ background: gradient(colors) }} />
                  <span className="bp-swatch-name">{PALETTE_NAMES[id]}</span>
                </button>
              )
            })}
          </div>
          {s.palette === 'custom' && <CustomStops />}
        </section>

        <section className="bp-section">
          <h2>Canvas</h2>
          <ToggleGroup
            className="bp-seg"
            value={[s.aspect]}
            onValueChange={(v) => v[0] && s.set({ aspect: v[0] })}
            aria-label="Aspect ratio"
          >
            {ASPECTS.map((a) => (
              <Toggle key={a} value={a} className="bp-seg-item">
                {a === 'free' ? 'Fit' : a}
              </Toggle>
            ))}
          </ToggleGroup>
          <button type="button" className="bp-btn bp-wide" onClick={actions.toggleFullscreen}>
            Fullscreen <kbd>F</kbd>
          </button>
        </section>

        <section className="bp-section">
          <h2>Export</h2>
          <button type="button" className="bp-btn bp-wide bp-primary" onClick={actions.savePng}>
            Save PNG
          </button>
          <p className="bp-note">MP4, PNG sequence and Record arrive in step 2.</p>
        </section>

        <footer className="bp-foot">
          <button type="button" className="bp-ghost" onClick={s.reset}>
            Reset to defaults
          </button>
        </footer>
      </aside>
    </>
  )
}

function SliderRow(props: {
  label: string
  unit: string
  min: number
  max: number
  step: number
  value: number
  onChange: (v: number) => void
}) {
  return (
    <div className="bp-slider-row">
      <div className="bp-row bp-row-tight">
        <span className="bp-label">{props.label}</span>
        <span className="bp-value">
          {props.value}
          <span className="bp-unit">{props.unit}</span>
        </span>
      </div>
      <Slider.Root
        className="bp-slider"
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step}
        onValueChange={(v) => props.onChange(v as number)}
        aria-label={props.label}
      >
        <Slider.Control className="bp-slider-control">
          <Slider.Track className="bp-slider-track">
            <Slider.Indicator className="bp-slider-fill" />
            <Slider.Thumb className="bp-slider-thumb" />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
    </div>
  )
}

function CustomStops() {
  const colors = useSettings((s) => s.customColors)
  const set = useSettings((s) => s.set)
  const update = (i: number, hex: string) => set({ customColors: colors.map((c, j) => (j === i ? hex : c)) })
  const remove = (i: number) => set({ customColors: colors.filter((_, j) => j !== i) })
  const add = () => set({ customColors: [...colors, colors[colors.length - 1] ?? '#ffffff'] })

  return (
    <div className="bp-stops">
      <div className="bp-stops-bar" style={{ background: gradient(colors) }} />
      <div className="bp-stops-row">
        {colors.map((c, i) => (
          <Popover.Root key={i}>
            <Popover.Trigger className="bp-stop" style={{ background: c }} aria-label={`Colour ${i + 1}, ${c}`} />
            <Popover.Portal>
              <Popover.Positioner sideOffset={8} side="bottom" align="start">
                <Popover.Popup className="bp-pop" data-ui>
                  <StopEditor
                    value={c}
                    onChange={(hex) => update(i, hex)}
                    onRemove={colors.length > 2 ? () => remove(i) : undefined}
                  />
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        ))}
        {colors.length < 10 && (
          <button type="button" className="bp-stop bp-stop-add" onClick={add} aria-label="Add colour">
            +
          </button>
        )}
      </div>
    </div>
  )
}

function StopEditor(props: { value: string; onChange: (hex: string) => void; onRemove?: () => void }) {
  const [draft, setDraft] = useState(props.value)
  const [bad, setBad] = useState(false)
  const commit = () => {
    const hex = normalizeHex(draft)
    if (hex) {
      props.onChange(hex)
      setDraft(hex)
      setBad(false)
    } else {
      setBad(true)
    }
  }
  return (
    <div className="bp-editor">
      <input
        type="color"
        className="bp-color"
        value={props.value}
        onChange={(e) => {
          props.onChange(e.target.value)
          setDraft(e.target.value)
          setBad(false)
        }}
        aria-label="Pick colour"
      />
      <input
        className="bp-hex"
        value={draft}
        spellCheck={false}
        aria-invalid={bad || undefined}
        aria-label="Hex code"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      {props.onRemove && (
        <button type="button" className="bp-ghost" onClick={props.onRemove}>
          Remove
        </button>
      )}
    </div>
  )
}
