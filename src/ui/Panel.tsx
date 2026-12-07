import { useRef, useState } from 'react'
import { Slider } from '@base-ui/react/slider'
import { Switch } from '@base-ui/react/switch'
import { NumberField } from '@base-ui/react/number-field'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { Toggle } from '@base-ui/react/toggle'
import { Popover } from '@base-ui/react/popover'
import { Menu } from '@base-ui/react/menu'
import {
  ASPECTS,
  MAX_COLORS,
  MAX_TOKENS,
  PRESETS,
  clipToken,
  presetColors,
  randomSeed,
  useSettings,
  type Aspect,
  type Characters,
} from '../settings.ts'
import { ColorPicker } from './ColorPicker.tsx'
import type { Actions } from '../App.tsx'
import './panel.css'

export function Panel({ actions }: { actions: Actions }) {
  const s = useSettings()
  const open = s.panelOpen

  return (
    <>
      <button
        type="button"
        className="reopen"
        data-ui
        data-shown={!open}
        data-instant={s.panelInstant || undefined}
        onClick={() => s.togglePanel(false)}
        tabIndex={open ? -1 : 0}
        aria-hidden={open}
      >
        Controls
      </button>

      <aside
        className="panel"
        data-ui
        data-open={open}
        data-instant={s.panelInstant || undefined}
        aria-label="Controls"
        inert={!open}
      >
        <header className="p-head">
          <span className="p-title">Field</span>
        </header>

        <section className="p-section">
          <h2>Motion</h2>
          <div className="p-row">
            <label className="p-label" htmlFor="p-auto">
              Auto
            </label>
            <Switch.Root id="p-auto" className="p-switch" checked={s.auto} onCheckedChange={(v) => s.set({ auto: v })}>
              <Switch.Thumb className="p-switch-thumb" />
            </Switch.Root>
          </div>
          <div className="p-row">
            <span className="p-label">Seed</span>
            <div className="p-inline">
              <NumberField.Root
                className="p-num"
                value={s.seed}
                min={0}
                max={999}
                onValueChange={(v) => v != null && s.set({ seed: v })}
              >
                <NumberField.Group className="p-num-group">
                  <NumberField.Decrement className="p-num-btn" aria-label="Previous seed">
                    −
                  </NumberField.Decrement>
                  <NumberField.Input className="p-num-input" aria-label="Seed" />
                  <NumberField.Increment className="p-num-btn" aria-label="Next seed">
                    +
                  </NumberField.Increment>
                </NumberField.Group>
              </NumberField.Root>
              <button type="button" className="p-btn" onClick={() => s.set({ seed: randomSeed() })}>
                Shuffle
              </button>
            </div>
          </div>
        </section>

        <section className="p-section">
          <h2>Tiles</h2>
          <SliderRow label="Size" unit="px" min={8} max={40} step={1} value={s.tileSize} onChange={(v) => s.set({ tileSize: v })} />
          <SliderRow label="Spacing" unit="px" min={0} max={6} step={0.5} value={s.gap} onChange={(v) => s.set({ gap: v })} />
        </section>

        <section className="p-section">
          <div className="p-row p-row-head">
            <h2>Colours</h2>
            <PresetMenu />
          </div>
          <Swatches />
        </section>

        <section className="p-section">
          <h2>Characters</h2>
          <Segmented
            label="Tile characters"
            value={s.characters}
            options={[
              { value: 'numbers', label: 'Numbers' },
              { value: 'custom', label: 'Custom' },
            ]}
            onChange={(v) => s.set({ characters: v as Characters })}
          />
          {s.characters === 'custom' && <Tokens />}
        </section>

        <section className="p-section">
          <h2>Canvas</h2>
          <Segmented
            label="Aspect ratio"
            value={s.aspect}
            options={ASPECTS.map((a) => ({ value: a, label: a === 'free' ? 'Fit' : a }))}
            onChange={(v) => s.set({ aspect: v as Aspect })}
          />
        </section>

        <section className="p-section">
          <h2>Export</h2>
          <SaveButton save={actions.savePng} />
        </section>

        <footer className="p-foot">
          <button type="button" className="p-ghost" onClick={s.reset}>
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
    <div className="p-slider-row">
      <div className="p-row p-row-tight">
        <span className="p-label">{props.label}</span>
        <span className="p-value">
          {props.value}
          <span className="p-unit">{props.unit}</span>
        </span>
      </div>
      <Slider.Root
        className="p-slider"
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step}
        onValueChange={(v) => props.onChange(v as number)}
        aria-label={props.label}
      >
        <Slider.Control className="p-slider-control">
          <Slider.Track className="p-slider-track">
            <Slider.Indicator className="p-slider-fill" />
            <Slider.Thumb className="p-slider-thumb" />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
    </div>
  )
}

/** Built-in palettes, as starting points that load into the swatches. */
function PresetMenu() {
  const set = useSettings((s) => s.set)
  return (
    <Menu.Root>
      <Menu.Trigger className="p-ghost p-menu-trigger">Presets</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={6}>
          <Menu.Popup className="pop p-menu" data-ui>
            {PRESETS.map((p) => (
              <Menu.Item key={p.id} className="p-menu-item" onClick={() => set({ colors: presetColors(p.id) })}>
                <span className="p-menu-chip" style={{ background: `linear-gradient(90deg, ${presetColors(p.id).join(', ')})` }} />
                {p.name}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/**
 * A segmented control whose highlight slides to the chosen option (state indication),
 * instead of jumping. Base UI's ToggleGroup keeps the keyboard and screen-reader behaviour.
 */
function Segmented(props: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
}) {
  const index = Math.max(
    0,
    props.options.findIndex((o) => o.value === props.value),
  )
  return (
    <ToggleGroup
      className="p-seg"
      value={[props.value]}
      onValueChange={(v) => v[0] && props.onChange(v[0])}
      aria-label={props.label}
      style={{ '--n': props.options.length, '--i': index } as React.CSSProperties}
    >
      <span className="p-seg-thumb" aria-hidden="true" />
      {props.options.map((o) => (
        <Toggle key={o.value} value={o.value} className="p-seg-item">
          {o.label}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}

/** Save PNG confirms itself: the label crossfades to "Saved" for a moment. */
function SaveButton(props: { save: () => Promise<void> }) {
  const [saved, setSaved] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const click = () => {
    void props
      .save()
      .then(() => {
        setSaved(true)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setSaved(false), 1200)
      })
      .catch(() => {
        // Nothing to confirm; the label stays as it was.
      })
  }
  return (
    <button type="button" className="p-btn p-wide p-primary p-save" data-saved={saved || undefined} onClick={click}>
      <span className="p-save-label">Save PNG</span>
      <span className="p-save-label" aria-hidden={!saved}>
        Saved
      </span>
    </button>
  )
}

function Swatches() {
  const colors = useSettings((s) => s.colors)
  const set = useSettings((s) => s.set)
  const rowRef = useRef<HTMLDivElement>(null)
  const update = (i: number, hex: string) => set({ colors: useSettings.getState().colors.map((c, j) => (j === i ? hex : c)) })
  const remove = (i: number) => set({ colors: colors.filter((_, j) => j !== i) })

  return (
    <div className="sw">
      <div
        className="sw-bar"
        style={{
          background: `linear-gradient(90deg, ${colors.join(', ')}), repeating-conic-gradient(#8a8a8a 0 25%, #c8c8c8 0 50%) 50% / 8px 8px`,
        }}
      />
      <div className="sw-row" ref={rowRef}>
        {colors.map((c, i) => (
          <Popover.Root key={i}>
            <Popover.Trigger className="sw-item" style={{ background: chip(c) }} aria-label={`Colour ${i + 1}, ${c}`} />
            <PickerPopup title={`Colour ${i + 1}`} onRemove={colors.length > 2 ? () => remove(i) : undefined}>
              <ColorPicker value={c} onChange={(hex) => update(i, hex)} />
            </PickerPopup>
          </Popover.Root>
        ))}
        {colors.length < MAX_COLORS && <AddSwatch anchor={rowRef} />}
      </div>
    </div>
  )
}

/** A swatch's fill: the colour over a checkerboard, so opacity shows. */
function chip(color: string) {
  return `linear-gradient(${color}, ${color}), repeating-conic-gradient(#8a8a8a 0 25%, #c8c8c8 0 50%) 50% / 8px 8px`
}

function PickerPopup(props: {
  title: string
  onRemove?: () => void
  anchor?: React.RefObject<HTMLElement | null>
  children: React.ReactNode
}) {
  return (
    <Popover.Portal>
      <Popover.Positioner side="left" align="start" sideOffset={10} collisionPadding={8} anchor={props.anchor}>
        <Popover.Popup className="pop cp-pop" data-ui>
          <div className="cp-head">
            <Popover.Title className="cp-title">{props.title}</Popover.Title>
            <div className="p-inline">
              {props.onRemove && (
                <Popover.Close className="cp-close" aria-label="Remove colour" onClick={props.onRemove}>
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                    <path
                      d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.6 8.5h4.8l.6-8.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </Popover.Close>
              )}
              <Popover.Close className="cp-close" aria-label="Close">
                <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </Popover.Close>
            </div>
          </div>
          {props.children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  )
}

/**
 * "+" opens the picker for a new colour, starting from the last one. The colour is only
 * added once you change it; closing without a change adds nothing.
 */
function AddSwatch(props: { anchor: React.RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState<number | null>(null)
  const colors = useSettings((s) => s.colors)
  const value = index != null ? colors[index] : colors[colors.length - 1]

  const change = (hex: string) => {
    const cur = useSettings.getState().colors
    if (index == null) {
      useSettings.getState().set({ colors: [...cur, hex] })
      setIndex(cur.length)
    } else {
      useSettings.getState().set({ colors: cur.map((c, j) => (j === index ? hex : c)) })
    }
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setIndex(null)
      }}
    >
      <Popover.Trigger className="sw-item sw-add" aria-label="Add colour">
        +
      </Popover.Trigger>
      {/* Pinned to the swatch row, not to "+": the new swatch pushes "+" along (or onto
          the next row), and the picker must not jump while you drag in it. */}
      <PickerPopup title="New colour" anchor={props.anchor}>
        <ColorPicker value={value} onChange={change} />
      </PickerPopup>
    </Popover.Root>
  )
}

/** Custom tile text: boxes of one or two characters. Empty a box to remove it. */
function Tokens() {
  const tokens = useSettings((s) => s.tokens)
  const set = useSettings((s) => s.set)
  const row = useRef<HTMLDivElement>(null)

  const change = (i: number, text: string) => set({ tokens: tokens.map((t, j) => (j === i ? clipToken(text) : t)) })
  const tidy = () => {
    const kept = useSettings.getState().tokens.filter((t) => t.length > 0)
    set({ tokens: kept.length ? kept : ['AI'] })
  }
  const add = () => {
    set({ tokens: [...tokens, ''] })
    requestAnimationFrame(() => {
      const inputs = row.current?.querySelectorAll('input')
      inputs?.[inputs.length - 1]?.focus()
    })
  }

  return (
    <div className="tk" ref={row}>
      {tokens.map((t, i) => (
        <input
          key={i}
          className="tk-item"
          value={t}
          spellCheck={false}
          autoCapitalize="characters"
          aria-label={`Text ${i + 1}`}
          onChange={(e) => change(i, e.target.value)}
          onBlur={tidy}
          onFocus={(e) => e.currentTarget.select()}
        />
      ))}
      {tokens.length < MAX_TOKENS && (
        <button type="button" className="tk-item tk-add" onClick={add} aria-label="Add text">
          +
        </button>
      )}
      <p className="p-note p-note-full">Up to two characters a box. Empty a box to remove it.</p>
    </div>
  )
}
