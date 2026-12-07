import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Slider } from '@base-ui/react/slider'
import { Switch } from '@base-ui/react/switch'
import { NumberField } from '@base-ui/react/number-field'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { Toggle } from '@base-ui/react/toggle'
import { Popover } from '@base-ui/react/popover'
import { Menu } from '@base-ui/react/menu'
import { Drawer } from '@base-ui/react/drawer'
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
import { useNarrow } from './useNarrow.ts'
import type { Actions } from '../App.tsx'
import './panel.css'

type SectionId = 'motion' | 'tiles' | 'colours' | 'characters' | 'canvas' | 'export'

type SectionDef = {
  id: SectionId
  title: string
  /** Extra control on the section's title row (Colours: Presets). */
  extra?: () => React.ReactNode
  Body: (props: { actions: Actions }) => React.ReactNode
  Icon: () => React.ReactNode
}

const SECTIONS: SectionDef[] = [
  { id: 'motion', title: 'Motion', Body: MotionBody, Icon: MotionIcon },
  { id: 'tiles', title: 'Tiles', Body: TilesBody, Icon: TilesIcon },
  { id: 'colours', title: 'Colours', extra: () => <PresetMenu />, Body: () => <Swatches />, Icon: ColoursIcon },
  { id: 'characters', title: 'Characters', Body: CharactersBody, Icon: CharactersIcon },
  { id: 'canvas', title: 'Canvas', Body: CanvasBody, Icon: CanvasIcon },
  { id: 'export', title: 'Export', Body: ExportBody, Icon: ExportIcon },
]

/** The side panel on larger screens, the tab bar and sheets on phones. */
export function Panel({ actions }: { actions: Actions }) {
  const narrow = useNarrow()
  const phoneMenu = usePhoneMenu()
  if (!narrow) return <SidePanel actions={actions} />
  return phoneMenu ? <PhoneMenu actions={actions} /> : <PhoneControls actions={actions} />
}

function SidePanel({ actions }: { actions: Actions }) {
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

        {SECTIONS.map(({ id, title, extra, Body }) => (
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
 * Phones: a tab bar along the bottom, one short sheet per group. Tap a tab to open its
 * sheet, tap it again (or swipe the sheet down) to close. The sheet is non-modal, so
 * the canvas above stays live and paintable while it is open.
 */
function PhoneControls({ actions }: { actions: Actions }) {
  const [tab, setTab] = useState<SectionId | null>(null)
  const bar = useRef<HTMLElement>(null)
  const setTabBarH = useSettings((s) => s.setTabBarH)
  const reset = useSettings((s) => s.reset)

  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    // The bar floats, so what matters is how much of the screen bottom it claims: from
    // its top edge down. Sheets sit just above that.
    const measure = () => {
      const claimed = window.innerHeight - el.getBoundingClientRect().top
      setTabBarH(claimed)
      document.documentElement.style.setProperty('--tabbar-h', `${claimed}px`)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
      setTabBarH(0)
    }
  }, [setTabBarH])

  const section = SECTIONS.find((x) => x.id === tab)

  return (
    <>
      <Drawer.Root
        open={tab !== null}
        onOpenChange={(open) => {
          if (!open) setTab(null)
        }}
        modal={false}
        disablePointerDismissal
      >
        <Drawer.Portal>
          <Drawer.Viewport className="m-viewport">
            <Drawer.Popup className="m-sheet" data-ui>
              <span className="m-handle" aria-hidden="true" />
              {section && (
                <>
                  <div className="m-head">
                    <Drawer.Title className="m-title">{section.title}</Drawer.Title>
                    {section.extra?.()}
                  </div>
                  <section.Body actions={actions} />
                  {section.id === 'export' && (
                    <button type="button" className="p-ghost m-reset" onClick={reset}>
                      Reset to defaults
                    </button>
                  )}
                </>
              )}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Floating, Instagram style: icons only, a soft pill behind the open tab. */}
      <nav
        ref={bar}
        className="m-tabbar"
        data-ui
        aria-label="Controls"
        style={
          {
            '--n': SECTIONS.length,
            '--i': Math.max(0, SECTIONS.findIndex((x) => x.id === tab)),
          } as React.CSSProperties
        }
        data-open={tab !== null || undefined}
      >
        <span className="m-tab-pill" aria-hidden="true" />
        {SECTIONS.map(({ id, title, Icon }) => (
          <button
            key={id}
            type="button"
            className="m-tab"
            aria-label={title}
            title={title}
            aria-pressed={tab === id}
            onClick={() => setTab((cur) => (cur === id ? null : id))}
          >
            <Icon />
          </button>
        ))}
      </nav>
    </>
  )
}

/** Phone layout to compare: #menu in the URL shows the corner menu, otherwise the tab bar. */
function usePhoneMenu(): boolean {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener('hashchange', notify)
      return () => window.removeEventListener('hashchange', notify)
    },
    () => location.hash === '#menu',
  )
}

/**
 * Phones, version B: one round button in the top-right corner. It expands into a menu of
 * the six groups (scaling out of the button, Emil's origin-aware popover), and a group's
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
                  {SECTIONS.map(({ id, title, Icon }) => (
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

function MotionBody() {
  const s = useSettings()
  return (
    <>
      <div className="p-row">
        <label className="p-label" htmlFor="p-auto">
          Auto
        </label>
        <Switch.Root id="p-auto" className="p-switch" checked={s.auto} onCheckedChange={(v) => s.set({ auto: v })}>
          <Switch.Thumb className="p-switch-thumb" />
        </Switch.Root>
      </div>
      {s.auto && (
        <SliderRow label="Cursors" unit="" min={1} max={6} step={1} value={s.cursors} onChange={(v) => s.set({ cursors: v })} />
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

function ExportBody({ actions }: { actions: Actions }) {
  return <SaveButton save={actions.savePng} />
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
  const set = useSettings((s) => s.set)
  return (
    <Menu.Root>
      <Menu.Trigger className="p-ghost p-menu-trigger">Presets</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="pop-layer" side="bottom" align="end" sideOffset={6}>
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
