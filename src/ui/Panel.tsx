import { useRef } from 'react'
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
          <button type="button" className="p-ghost" onClick={() => s.togglePanel(false)}>
            Hide <kbd>H</kbd>
          </button>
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
          <ToggleGroup
            className="p-seg p-seg-2"
            value={[s.characters]}
            onValueChange={(v) => v[0] && s.set({ characters: v[0] as Characters })}
            aria-label="Tile characters"
          >
            <Toggle value="numbers" className="p-seg-item">
              Numbers
            </Toggle>
            <Toggle value="custom" className="p-seg-item">
              Custom
            </Toggle>
          </ToggleGroup>
          {s.characters === 'custom' && <Tokens />}
        </section>

        <section className="p-section">
          <h2>Canvas</h2>
          <ToggleGroup
            className="p-seg"
            value={[s.aspect]}
            onValueChange={(v) => v[0] && s.set({ aspect: v[0] })}
            aria-label="Aspect ratio"
          >
            {ASPECTS.map((a) => (
              <Toggle key={a} value={a} className="p-seg-item">
                {a === 'free' ? 'Fit' : a}
              </Toggle>
            ))}
          </ToggleGroup>
          <button type="button" className="p-btn p-wide" onClick={actions.toggleFullscreen}>
            Fullscreen <kbd>F</kbd>
          </button>
        </section>

        <section className="p-section">
          <h2>Export</h2>
          <button type="button" className="p-btn p-wide p-primary" onClick={actions.savePng}>
            Save PNG
          </button>
          <p className="p-note">MP4, PNG sequence and Record arrive in step 2.</p>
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

function Swatches() {
  const colors = useSettings((s) => s.colors)
  const set = useSettings((s) => s.set)
  const update = (i: number, hex: string) => set({ colors: useSettings.getState().colors.map((c, j) => (j === i ? hex : c)) })
  const remove = (i: number) => set({ colors: colors.filter((_, j) => j !== i) })
  const add = () => set({ colors: [...colors, colors[colors.length - 1] ?? '#ffffff'] })

  return (
    <div className="sw">
      <div className="sw-bar" style={{ background: `linear-gradient(90deg, ${colors.join(', ')})` }} />
      <div className="sw-row">
        {colors.map((c, i) => (
          <Popover.Root key={i}>
            <Popover.Trigger className="sw-item" style={{ background: c }} aria-label={`Colour ${i + 1}, ${c}`} />
            <Popover.Portal>
              <Popover.Positioner side="left" align="start" sideOffset={12} collisionPadding={8}>
                <Popover.Popup className="pop cp-pop" data-ui>
                  <div className="cp-head">
                    <Popover.Title className="cp-title">Colour {i + 1}</Popover.Title>
                    <div className="p-inline">
                      {colors.length > 2 && (
                        <Popover.Close className="p-ghost" onClick={() => remove(i)}>
                          Remove
                        </Popover.Close>
                      )}
                      <Popover.Close className="cp-close" aria-label="Close">
                        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                          <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                        </svg>
                      </Popover.Close>
                    </div>
                  </div>
                  <ColorPicker value={c} onChange={(hex) => update(i, hex)} />
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        ))}
        {colors.length < MAX_COLORS && (
          <button type="button" className="sw-item sw-add" onClick={add} aria-label="Add colour">
            +
          </button>
        )}
      </div>
    </div>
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
