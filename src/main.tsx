import '@fontsource/dm-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/space-grotesk/500.css'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { FIELD_EASE_CSS } from './lib/easing.ts'

// The panel slides on the same Field easing as the canvas frame. Older browsers without
// linear() keep the drawer curve set in panel.css.
if (typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0, 1)')) {
  document.documentElement.style.setProperty('--ease-field', FIELD_EASE_CSS)
}

createRoot(document.getElementById('root')!).render(<App />)
