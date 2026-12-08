import { useRef, useState, useSyncExternalStore } from 'react'
import { Slider } from '@base-ui/react/slider'
import { Switch } from '@base-ui/react/switch'
import { NumberField } from '@base-ui/react/number-field'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { Toggle } from '@base-ui/react/toggle'
import { Popover } from '@base-ui/react/popover'
import { Menu } from '@base-ui/react/menu'
import { Select } from '@base-ui/react/select'
import { LOOP_LENGTHS } from '../params.ts'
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
import { EFFECT_DEFS, EFFECT_PRESETS, MAX_EFFECTS, effectDef, newLayer, type EffectLayer, type EffectType } from '../effects.ts'
import { ColorPicker } from './ColorPicker.tsx'
import { useNarrow } from './useNarrow.ts'
import { clock, useElapsed, useExport } from '../exportState.ts'
import type { ExportFormat, ExportSize } from '../lib/exporters.ts'
import type { Actions } from '../App.tsx'
import { DESKTOP_QUERY, useHands } from '../hands/handsState.ts'
import './panel.css'

type SectionId = 'motion' | 'hands' | 'tiles' | 'colours' | 'characters' | 'canvas' | 'effects' | 'export'

type SectionDef = {
  id: SectionId
  title: string
  /** Extra controls on the section's title row (Colours: Presets; Effects: Presets and +). */
  extra?: () => React.ReactNode
  Body: (props: { actions: Actions }) => React.ReactNode
  Icon: () => React.ReactNode
  /** Only in the side panel on a computer (a mouse or trackpad), never in the phone menu. */
  desktopOnly?: boolean
}

const SECTIONS: SectionDef[] = [
  { id: 'motion', title: 'Motion', Body: MotionBody, Icon: MotionIcon },
  { id: 'hands', title: 'Hands', Body: HandsBody, Icon: HandIcon, desktopOnly: true },
  { id: 'tiles', title: 'Tiles', Body: TilesBody, Icon: TilesIcon },
  { id: 'colours', title: 'Colours', extra: () => <PresetMenu />, Body: () => <Swatches />, Icon: ColoursIcon },
  { id: 'characters', title: 'Characters', Body: CharactersBody, Icon: CharactersIcon },
  { id: 'canvas', title: 'Canvas', Body: CanvasBody, Icon: CanvasIcon },
  { id: 'effects', title: 'Effects', extra: () => <EffectsExtra />, Body: () => <EffectsBody />, Icon: EffectsIcon },
  { id: 'export', title: 'Export', Body: ExportBody, Icon: ExportIcon },
]

/** The side panel on larger screens, the tab bar and sheets on phones. */
export function Panel({ actions }: { actions: Actions }) {
  const narrow = useNarrow()
  return narrow ? <PhoneMenu actions={actions} /> : <SidePanel actions={actions} />
}

function SidePanel({ actions }: { actions: Actions }) {
  const s = useSettings()
  const open = s.panelOpen
  const desktop = useMedia(DESKTOP_QUERY)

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

        {SECTIONS.filter((x) => desktop || !x.desktopOnly).map(({ id, title, extra, Body }) => (
          <section key={id} className="p-section">
            {extra ? (
              <div className="p-row p-row-head">
                <h2>{title}</h2>
                {extra()}
              </div>
            ) : (
              <h2>{title}</h2>
            )}
            <Body actions={actions} />
          </section>
        ))}

        <footer className="p-foot">
          <button type="button" className="p-ghost" onClick={s.reset}>
            Reset to defaults
          </button>
        </footer>
      </aside>
    </>
  )
}

/**
 * Phones: one round button in the top-right corner. It expands into a menu of
 * the seven groups (scaling out of the button, Emil's origin-aware popover), and a group's
 * controls slide in with a back arrow. Tapping the canvas closes it.
 */
function PhoneMenu({ actions }: { actions: Actions }) {
  const [open, setOpen] = useState(false)
  const [section, setSection] = useState<SectionId | null>(null)
  const reset = useSettings((s) => s.reset)
  const current = SECTIONS.find((x) => x.id === section)

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setSection(null)
      }}
    >
      <Popover.Trigger className="mm-button" data-ui aria-label={open ? 'Close controls' : 'Controls'}>
        <span className="mm-glyph" data-open={open || undefined}>
          <SlidersIcon />
          <CloseIcon />
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="pop-layer" side="bottom" align="end" sideOffset={10} collisionPadding={12}>
          <Popover.Popup className="mm-popup" data-ui>
            {current ? (
              <div className="mm-page" key={current.id} data-dir="in">
                <div className="mm-head">
                  <button type="button" className="mm-back" onClick={() => setSection(null)} aria-label="Back">
                    <ChevronLeftIcon />
                  </button>
                  <Popover.Title className="mm-title">{current.title}</Popover.Title>
                  <span className="mm-extra">{current.extra?.()}</span>
                </div>
                <div className="mm-body">
                  <current.Body actions={actions} />
                  {current.id === 'export' && (
                    <button type="button" className="p-ghost m-reset" onClick={reset}>
                      Reset to defaults
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="mm-page" key="list" data-dir="out">
                <Popover.Title className="mm-list-title">Field</Popover.Title>
                <ul className="mm-list">
                  {SECTIONS.filter((x) => !x.desktopOnly).map(({ id, title, Icon }) => (
                    <li key={id}>
                      <button type="button" className="mm-row" onClick={() => setSection(id)}>
                        <Icon />
                        <span>{title}</span>
                        <ChevronRightIcon />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** Hands: the camera switch. On, your hands paint through the camera (src/hands). */
function HandsBody() {
  const h = useHands()
  return (
    <>
      <div className="p-row">
        <label className="p-label" htmlFor="p-hands">
          Camera
        </label>
        <span className="p-inline">
          <Switch.Root
            id="p-hands"
            className="p-switch"
            checked={h.on}
            onCheckedChange={(v) => h.set(v ? { on: true, error: null, collapsed: false } : { on: false })}
          >
            <Switch.Thumb className="p-switch-thumb" />
          </Switch.Root>
        </span>
      </div>
      {h.status === 'running' && <p className="p-note">Point to paint, pinch for a ripple, make a fist to lift.</p>}
    </>
  )
}

function useMedia(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', notify)
      return () => mq.removeEventListener('change', notify)
    },
    () => window.matchMedia(query).matches,
  )
}

function MotionBody() {
  const s = useSettings()
  return (
    <>
      <div className="p-row">
        <label className="p-label" htmlFor="p-auto">
          Auto
        </label>
        {/* Turning Auto off ends a loop: the cursors are what repeats. */}
        <Switch.Root
          id="p-auto"
          className="p-switch"
          checked={s.auto}
          onCheckedChange={(v) => s.set(v ? { auto: true } : { auto: false, loop: false })}
        >
          <Switch.Thumb className="p-switch-thumb" />
        </Switch.Root>
      </div>
      {s.auto && (
        <SliderRow label="Cursors" unit="" min={1} max={6} step={1} value={s.cursors} onChange={(v) => s.set({ cursors: v })} />
      )}
      <div className="p-row">
        <label className="p-label" htmlFor="p-loop">
          Loop
        </label>
        {/* Turning Loop on turns Auto on. */}
        <Switch.Root
          id="p-loop"
          className="p-switch"
          checked={s.loop}
          onCheckedChange={(v) => s.set(v ? { loop: true, auto: true } : { loop: false })}
        >
          <Switch.Thumb className="p-switch-thumb" />
        </Switch.Root>
      </div>
      {s.loop && (
        <>
          <Segmented
            label="Loop length"
            value={String(s.loopSeconds)}
            options={LOOP_LENGTHS.map((n) => ({ value: String(n), label: `${n} s` }))}
            onChange={(v) => s.set({ loopSeconds: Number(v) })}
          />
          <p className="p-note loop-note">The cursors repeat every {s.loopSeconds} s. Video exports one seamless loop that starts mid-motion.</p>
        </>
      )}
      <SliderRow label="Brush size" unit="" min={5} max={100} step={1} value={s.brush} onChange={(v) => s.set({ brush: v })} />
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
    </>
  )
}

function TilesBody() {
  const s = useSettings()
  return (
    <>
      <SliderRow label="Size" unit="px" min={8} max={40} step={1} value={s.tileSize} onChange={(v) => s.set({ tileSize: v })} />
      <SliderRow label="Spacing" unit="px" min={0} max={6} step={0.5} value={s.gap} onChange={(v) => s.set({ gap: v })} />
    </>
  )
}

function CharactersBody() {
  const s = useSettings()
  return (
    <>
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
    </>
  )
}

function CanvasBody() {
  const s = useSettings()
  return (
    <Segmented
      label="Aspect ratio"
      value={s.aspect}
      options={ASPECTS.map((a) => ({ value: a, label: a === 'free' ? 'Fit' : a }))}
      onChange={(v) => s.set({ aspect: v as Aspect })}
    />
  )
}

/**
 * Export, Figma style: the two choices that matter most (Size, Format) as dropdowns in one
 * row, the rarer ones (frame rate, length) one level deeper behind •••. Then one action:
 * Export PNG for a still; Record for motion (MP4 or frames), which counts down (or runs
 * until Stop) and exports the take when it ends. Apple: common path first, rest deeper.
 */
function ExportBody({ actions }: { actions: Actions }) {
  const s = useSettings()
  const since = useExport((x) => x.recordingSince)
  const limit = useExport((x) => x.recordLimit)
  const takeSeconds = useExport((x) => x.takeSeconds)
  const busy = useExport((x) => x.progress != null)
  const message = useExport((x) => x.message)
  const elapsed = useElapsed(since)
  // Re-measure when the engine appears, the window changes size, or the frame changes.
  useExport((x) => x.ready)
  useExport((x) => x.frameTick)
  useSyncExternalStore(
    (notify) => {
      window.addEventListener('resize', notify)
      return () => window.removeEventListener('resize', notify)
    },
    () => `${window.innerWidth}x${window.innerHeight}`,
  )
  const recording = since != null
  const video = s.exportFormat !== 'png'
  const looping = video && s.loop && s.auto
  const dims = (size: ExportSize) => {
    const d = actions.dimensions(size)
    return d ? `${d.width} × ${d.height}` : ''
  }
  // A still exports what is on screen; motion records, then exports the take.
  const mainLabel = recording
    ? `Stop ${limit ? clock(Math.ceil(Math.max(0, limit - elapsed))) : clock(elapsed)}`
    : looping
      ? `Export ${s.loopSeconds} s loop`
      : !video
      ? 'Export PNG'
      : s.clipSeconds
        ? `Record ${s.clipSeconds} s`
        : 'Record'
  const onMain = () => {
    if (recording) actions.stopRecording()
    else if (looping) void actions.runExport()
    else if (video) actions.startRecording()
    else void actions.runExport()
  }

  return (
    <>
      <div className="x-row">
        <Dropdown
          label="Size"
          className="x-size"
          value={s.exportSize}
          options={[
            { value: 'screen', label: 'Screen', hint: dims('screen') },
            { value: '1080', label: '1080p', hint: dims('1080') },
            { value: '2160', label: '4K', hint: dims('2160') },
          ]}
          onChange={(v) => s.set({ exportSize: v as ExportSize })}
        />
        <Dropdown
          label="Format"
          className="x-format"
          value={s.exportFormat}
          options={[
            { value: 'png', label: 'PNG' },
            { value: 'mp4', label: 'MP4' },
            { value: 'frames', label: 'PNG sequence' },
          ]}
          onChange={(v) => s.set({ exportFormat: v as ExportFormat })}
        />
        <MoreOptions disabled={!video} />
      </div>
      <button
        type="button"
        className="p-btn p-wide p-primary p-rec"
        data-recording={recording || undefined}
        onClick={onMain}
        disabled={busy}
      >
        {video && !looping && <span className={recording ? 'rec-dot' : 'rec-dot rec-dot-idle'} aria-hidden="true" />}
        {mainLabel}
      </button>
      {video && !looping && takeSeconds != null && !recording && (
        <div className="x-take">
          <span>
            Last take <span className="p-value">{clock(takeSeconds)}</span>
          </span>
          <button type="button" className="p-ghost" onClick={() => void actions.runExport()} disabled={busy}>
            Export again
          </button>
        </div>
      )}
      {message && <p className="p-note p-msg">{message}</p>}
    </>
  )
}

/**
 * Effects, Figma style: a stack of rows, each an eye (show or hide), the effect as a
 * dropdown, its settings one level deeper behind a button, and − to remove it. + on the
 * title row adds the next effect not yet in the stack; Presets loads a whole look.
 */
function EffectsBody() {
  const effects = useSettings((s) => s.effects)
  const set = useSettings((s) => s.set)
  const update = (i: number, layer: EffectLayer) =>
    set({ effects: useSettings.getState().effects.map((l, j) => (j === i ? layer : l)) })
  const remove = (i: number) => set({ effects: useSettings.getState().effects.filter((_, j) => j !== i) })

  if (effects.length === 0) {
    return <p className="p-note fx-empty">None yet. Add one with +, or pick a preset.</p>
  }
  return (
    <div className="fx-list">
      {effects.map((layer, i) => (
        <EffectRow
          key={layer.type}
          layer={layer}
          taken={effects.filter((_, j) => j !== i).map((l) => l.type)}
          onChange={(l) => update(i, l)}
          onRemove={() => remove(i)}
        />
      ))}
    </div>
  )
}

function EffectRow(props: {
  layer: EffectLayer
  taken: EffectType[]
  onChange: (layer: EffectLayer) => void
  onRemove: () => void
}) {
  const { layer } = props
  const def = effectDef(layer.type)
  return (
    <div className="fx-row" data-off={!layer.on || undefined}>
      <button
        type="button"
        className="dd-more fx-eye"
        aria-label={layer.on ? `Hide ${def.name}` : `Show ${def.name}`}
        aria-pressed={layer.on}
        onClick={() => props.onChange({ ...layer, on: !layer.on })}
      >
        {layer.on ? <EyeIcon /> : <EyeOffIcon />}
      </button>
      <Dropdown
        label="Effect"
        className="fx-type"
        value={layer.type}
        options={EFFECT_DEFS.map((d) => ({ value: d.type, label: d.name, disabled: props.taken.includes(d.type) }))}
        onChange={(v) => props.onChange({ ...newLayer(v as EffectType), on: layer.on })}
      />
      <EffectSettings layer={layer} onChange={props.onChange} />
      <button type="button" className="dd-more" aria-label={`Remove ${def.name}`} onClick={props.onRemove}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}

/** An effect's sliders, in a popover beside the panel so the picture stays in view. */
function EffectSettings(props: { layer: EffectLayer; onChange: (layer: EffectLayer) => void }) {
  const narrow = useNarrow()
  const def = effectDef(props.layer.type)
  const setValue = (key: string, v: number) => {
    const cur = useSettings.getState().effects.find((l) => l.type === props.layer.type) ?? props.layer
    props.onChange({ ...cur, values: { ...cur.values, [key]: v } })
  }
  return (
    <Popover.Root>
      <Popover.Trigger className="dd-more" aria-label={`${def.name} settings`}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <circle cx="10" cy="5" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="6" cy="11" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="pop-layer"
          side={narrow ? 'bottom' : 'left'}
          align={narrow ? 'end' : 'start'}
          sideOffset={narrow ? 6 : 14}
          collisionPadding={8}
        >
          <Popover.Popup className="pop x-more fx-pop" data-ui>
            <div className="cp-head">
              <Popover.Title className="x-more-title">{def.title ?? def.name}</Popover.Title>
              <Popover.Close className="cp-close" aria-label="Close">
                <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </Popover.Close>
            </div>
            <p className="p-note fx-note">{def.note}</p>
            {def.controls.map((c) => (
              <SliderRow
                key={c.key}
                label={c.label}
                unit={c.unit}
                min={c.min}
                max={c.max}
                step={c.step}
                value={props.layer.values[c.key] ?? c.value}
                onChange={(v) => setValue(c.key, v)}
              />
            ))}
            <button
              type="button"
              className="p-ghost fx-reset"
              onClick={() => props.onChange({ ...newLayer(props.layer.type), on: props.layer.on })}
            >
              Reset
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** The Effects title row: the preset picker and + (the next effect not in the stack). */
function EffectsExtra() {
  const effects = useSettings((s) => s.effects)
  const base = useSettings((s) => s.effectPreset)
  const set = useSettings((s) => s.set)
  const free = EFFECT_DEFS.find((d) => !effects.some((l) => l.type === d.type))
  return (
    <div className="p-inline">
      <PresetPicker
        label="Effects preset"
        status={effectStatus(effects, base)}
        items={EFFECT_PRESETS.map((p) => ({ id: p.id, name: p.name }))}
        onPick={(id) => {
          const p = EFFECT_PRESETS.find((x) => x.id === id)
          if (p) set({ effects: p.layers(), effectPreset: p.id })
        }}
      />
      <button
        type="button"
        className="dd-more fx-add"
        aria-label="Add effect"
        disabled={!free || effects.length >= MAX_EFFECTS}
        onClick={() => free && set({ effects: [...effects, newLayer(free.type)] })}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}

type PresetStatus = { id: string | null; name: string; edited: boolean }

/**
 * Which preset the swatches show, worked out from the swatches themselves: an exact
 * match by name; the preset last loaded, "edited", while it keeps the same number of
 * swatches; otherwise Custom. So Reset and a hand-rebuilt preset both read true.
 */
function colourStatus(colors: string[], base: string | null): PresetStatus {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c.toLowerCase() === b[i].toLowerCase())
  const exact = PRESETS.find((p) => same(presetColors(p.id), colors))
  if (exact) return { id: exact.id, name: exact.name, edited: false }
  const from = PRESETS.find((p) => p.id === base)
  if (from && presetColors(from.id).length === colors.length) return { id: from.id, name: from.name, edited: true }
  return { id: null, name: 'Custom', edited: false }
}

/** Likewise for effects: edited while the stack holds the same effects as the preset. */
function effectStatus(effects: EffectLayer[], base: string | null): PresetStatus {
  const key = (list: EffectLayer[]) => JSON.stringify(list.map((l) => [l.type, l.on, l.values]))
  const now = key(effects)
  const exact = EFFECT_PRESETS.find((p) => key(p.layers()) === now)
  if (exact) return { id: exact.id, name: exact.name, edited: false }
  const from = EFFECT_PRESETS.find((p) => p.id === base)
  const types = (list: EffectLayer[]) => list.map((l) => l.type).sort().join(',')
  if (from && from.layers().length > 0 && types(from.layers()) === types(effects)) {
    return { id: from.id, name: from.name, edited: true }
  }
  return { id: null, name: 'Custom', edited: false }
}

/**
 * A preset menu whose trigger names the active preset ("Dusk", "Lens (edited)",
 * "Custom") and whose list ticks it, like the Export dropdowns. Picking the active
 * preset again reverts any edits.
 */
function PresetPicker(props: {
  label: string
  status: PresetStatus
  items: { id: string; name: string; chip?: string }[]
  onPick: (id: string) => void
}) {
  const { status } = props
  return (
    <Menu.Root>
      <Menu.Trigger className="p-ghost p-menu-trigger pp-trigger" aria-label={`${props.label}: ${status.name}${status.edited ? ', edited' : ''}`}>
        <span className="pp-name">{status.name}</span>
        {status.edited && <span className="pp-edited">(edited)</span>}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="pop-layer" side="bottom" align="end" sideOffset={6}>
          <Menu.Popup className="pop p-menu pp-menu" data-ui>
            {props.items.map((p) => (
              <Menu.Item key={p.id} className="p-menu-item pp-item" onClick={() => props.onPick(p.id)}>
                <span className="pp-check" aria-hidden="true">
                  {status.id === p.id && (
                    <svg width="14" height="14" viewBox="0 0 14 14">
                      <path d="M3 7.5l2.5 2.5L11 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                {p.chip && <span className="p-menu-chip" style={{ background: p.chip }} />}
                {p.name}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** A Figma-style dropdown: the chosen option in a compact field, a checked list on open. */
function Dropdown(props: {
  label: string
  className?: string
  value: string
  options: { value: string; label: string; hint?: string; disabled?: boolean }[]
  onChange: (value: string) => void
}) {
  return (
    <Select.Root
      value={props.value}
      onValueChange={(v) => v != null && props.onChange(v as string)}
      items={props.options.map((o) => ({ value: o.value, label: o.label }))}
    >
      <Select.Trigger className={`dd-trigger ${props.className ?? ''}`} aria-label={props.label}>
        <Select.Value className="dd-value" />
        <Select.Icon className="dd-icon">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="pop-layer" sideOffset={4}>
          <Select.Popup className="pop dd-popup" data-ui>
            {props.options.map((o) => (
              <Select.Item key={o.value} value={o.value} className="dd-item" disabled={o.disabled}>
                <Select.ItemIndicator className="dd-check">
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                    <path d="M3 7.5l2.5 2.5L11 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </Select.ItemIndicator>
                <Select.ItemText className="dd-text">{o.label}</Select.ItemText>
                {o.hint && <span className="dd-hint">{o.hint}</span>}
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

/** ••• : video options one level deeper — frame rate and length. */
function MoreOptions({ disabled }: { disabled: boolean }) {
  const s = useSettings()
  return (
    <Popover.Root>
      <Popover.Trigger className="dd-more" aria-label="Video options" disabled={disabled}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
          <circle cx="8" cy="8" r="1.3" fill="currentColor" />
          <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="pop-layer" side="bottom" align="end" sideOffset={6} collisionPadding={8}>
          <Popover.Popup className="pop x-more" data-ui>
            <Popover.Title className="x-more-title">Video</Popover.Title>
            <span className="p-label x-more-label">Frame rate</span>
            <Segmented
              label="Frame rate"
              value={String(s.exportFps)}
              options={[
                { value: '30', label: '30 fps' },
                { value: '60', label: '60 fps' },
              ]}
              onChange={(v) => s.set({ exportFps: Number(v) as 30 | 60 })}
            />
            {s.loop && s.auto ? (
              <p className="p-note">Loop is on: exports one {s.loopSeconds} s loop. Set its length in Motion.</p>
            ) : (
              <>
            <span className="p-label x-more-label">Length</span>
            <Segmented
              label="Length"
              value={String(s.clipSeconds)}
              options={[
                { value: '5', label: '5 s' },
                { value: '10', label: '10 s' },
                { value: '20', label: '20 s' },
                { value: '0', label: '∞' },
              ]}
              onChange={(v) => s.set({ clipSeconds: Number(v) })}
            />
            <p className="p-note">
              {s.clipSeconds
                ? `Record counts down ${s.clipSeconds} s, then exports.`
                : 'Record runs until you press Stop, then exports.'}
            </p>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/* Tab icons: Geist icons (Geist UI, MIT, github.com/geist-org/icons), 24 px grid,
   1.5 px stroke, inlined so no icon package is needed for six glyphs. */
function Svg(props: { children: React.ReactNode }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      shapeRendering="geometricPrecision"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  )
}
function MotionIcon() {
  return (
    <Svg>
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </Svg>
  )
}
function TilesIcon() {
  return (
    <Svg>
      <path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" />
    </Svg>
  )
}
function ColoursIcon() {
  return (
    <Svg>
      <path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z" />
    </Svg>
  )
}
function CharactersIcon() {
  return (
    <Svg>
      <path d="M4 7V4h16v3M9 20h6M12 4v16" />
    </Svg>
  )
}
function CanvasIcon() {
  return (
    <Svg>
      <path d="M6.13 1L6 16a2 2 0 002 2h15" />
      <path d="M1 6.13L16 6a2 2 0 012 2v15" />
    </Svg>
  )
}
function SlidersIcon() {
  return (
    <Svg>
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </Svg>
  )
}
function CloseIcon() {
  return (
    <Svg>
      <path d="M18 6L6 18M6 6l12 12" />
    </Svg>
  )
}
function HandIcon() {
  return (
    <Svg>
      <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7 6 6 0 0 1-5-2.7L3.3 14a1.5 1.5 0 0 1 2.4-1.8L8 15" />
    </Svg>
  )
}
function ChevronLeftIcon() {
  return (
    <Svg>
      <path d="M15 18l-6-6 6-6" />
    </Svg>
  )
}
function ChevronRightIcon() {
  return (
    <Svg>
      <path d="M9 18l6-6-6-6" />
    </Svg>
  )
}
function EffectsIcon() {
  return (
    <Svg>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </Svg>
  )
}
function EyeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" strokeLinejoin="round" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  )
}
function EyeOffIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
      <path d="M2.5 9.5c1.3 1.6 3.2 3 5.5 3s4.2-1.4 5.5-3M4.5 11.4l-1 1.3M8 12.5v1.6M11.5 11.4l1 1.3" />
    </svg>
  )
}
function ExportIcon() {
  return (
    <Svg>
      <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </Svg>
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
        <Slider.Control className="p-slider-control" data-base-ui-swipe-ignore="">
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
  const colors = useSettings((s) => s.colors)
  const base = useSettings((s) => s.colorPreset)
  const set = useSettings((s) => s.set)
  return (
    <PresetPicker
      label="Colour preset"
      status={colourStatus(colors, base)}
      items={PRESETS.map((p) => ({ id: p.id, name: p.name, chip: `linear-gradient(90deg, ${presetColors(p.id).join(', ')})` }))}
      onPick={(id) => {
        const p = PRESETS.find((x) => x.id === id)
        if (p) set({ colors: presetColors(p.id), colorPreset: p.id })
      }}
    />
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
  // Phones: above the swatch, centred (no room beside it).
  const narrow = useNarrow()
  return (
    <Popover.Portal>
      <Popover.Positioner
        className="pop-layer"
        side={narrow ? 'top' : 'left'}
        align={narrow ? 'center' : 'start'}
        sideOffset={10}
        collisionPadding={8}
        anchor={props.anchor}
      >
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
