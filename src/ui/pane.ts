import { Pane } from 'tweakpane'
import type { Params } from '../params.ts'

export type PaneHandlers = {
  onChange: () => void
  onUploadMedia: () => void
  onClearMedia: () => void
  onPng: () => void
  onRecord: () => void
}

export type PaneController = {
  refresh: () => void
  dispose: () => void
  setRecording: (active: boolean, secondsLeft: number) => void
}

export function installPane(host: HTMLElement, params: Params, handlers: PaneHandlers): PaneController {
  const pane = new Pane({ container: host, title: 'Parameters' })
  pane.on('change', () => handlers.onChange())

  const look = pane.addFolder({ title: 'Look', expanded: true })
  look.addBinding(params, 'tileSize', { label: 'tile size', min: 6, max: 40, step: 1 })
  look.addBinding(params, 'gap', { label: 'gap', min: 0, max: 4, step: 0.25 })
  look.addBinding(params, 'palette', {
    label: 'palette',
    options: {
      Reference: 'reference',
      Iris: 'iris',
      Aurora: 'aurora',
      Prism: 'prism',
      Lagoon: 'lagoon',
      Heat: 'heat',
      Ember: 'ember',
    },
  })
  look.addBinding(params, 'pattern', {
    label: 'pattern',
    options: { Smooth: 'simplex', Cellular: 'worley', Ridged: 'ridged' },
  })
  look.addBinding(params, 'noiseScale', { label: 'scale', min: 0.6, max: 5, step: 0.05 })
  look.addBinding(params, 'noiseSeed', { label: 'seed', min: 0, max: 999, step: 1 })
  look.addBinding(params, 'cutoff', { label: 'cutoff', min: 0, max: 0.85, step: 0.01 })
  look.addBinding(params, 'content', {
    label: 'characters',
    options: { Numbers: 'numbers', Letters: 'letters', Symbols: 'symbols', None: 'none' },
  })

  const motion = pane.addFolder({ title: 'Motion', expanded: true })
  motion.addBinding(params, 'speed', { label: 'speed', min: 0, max: 1, step: 0.01 })
  motion.addBinding(params, 'strength', { label: 'ripple strength', min: 0, max: 1, step: 0.01 })
  motion.addBinding(params, 'smoothness', { label: 'smoothness', min: 0, max: 1, step: 0.01 })
  motion.addBinding(params, 'persistence', { label: 'persistence', min: 0, max: 1, step: 0.01 })
  motion.addBinding(params, 'reveal', { label: 'reveal radius', min: 0, max: 1, step: 0.01 })

  const source = pane.addFolder({ title: 'Source', expanded: false })
  source.addBinding(params, 'mediaBlend', { label: 'picture', min: 0, max: 1, step: 0.01 })
  const fileName = document.createElement('div')
  fileName.className = 'file-name'
  fileName.textContent = 'No image or video'
  source.element.append(fileName)
  source.addButton({ title: 'Upload image or video' }).on('click', () => handlers.onUploadMedia())
  source.addButton({ title: 'Clear source' }).on('click', () => handlers.onClearMedia())

  const exp = pane.addFolder({ title: 'Export', expanded: false })
  exp.addBinding(params, 'exportPreset', {
    label: 'resolution',
    options: {
      Viewport: 'viewport',
      '1920×1080': '1920x1080',
      '1080×1920': '1080x1920',
      '1080×1080': '1080x1080',
      '1280×720': '1280x720',
    },
  })
  exp.addBinding(params, 'recordSeconds', { label: 'video seconds', min: 1, max: 30, step: 1 })
  const actions = document.createElement('div')
  actions.className = 'pane-actions'
  const png = button('Save PNG', () => handlers.onPng())
  const record = button('Record video', () => handlers.onRecord())
  actions.append(png, record)
  exp.element.append(actions)

  return {
    refresh() {
      pane.refresh()
      fileName.textContent = params.mediaName === 'none' ? 'No image or video' : params.mediaName
    },
    dispose() {
      pane.dispose()
    },
    setRecording(active, secondsLeft) {
      record.textContent = active ? `Stop (${secondsLeft.toFixed(1)}s)` : 'Record video'
    },
  }
}

function button(label: string, onClick: () => void) {
  const el = document.createElement('button')
  el.type = 'button'
  el.textContent = label
  el.addEventListener('click', onClick)
  return el
}
