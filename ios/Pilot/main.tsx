import { createRoot } from 'react-dom/client'
import '../../src/index.css'
import App from '../../src/App.tsx'
import './Pilot.css'

// Safari may also pan the visual viewport to reveal the focused field.
// Subtract that pan from the native keyboard overlap instead of moving twice.
const viewport = window.visualViewport
if (viewport) {
  const reportPan = () => document.documentElement.style.setProperty(
    '--ios-pan', Math.max(0, viewport.offsetTop) + 'px',
  )
  viewport.addEventListener('scroll', reportPan)
  viewport.addEventListener('resize', reportPan)
  reportPan()
}

// WebKit can expose getRandomValues but not randomUUID on local file origins.
if (typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(crypto, 'randomUUID', {
    value() {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      bytes[6] = (bytes[6] & 15) | 64
      bytes[8] = (bytes[8] & 63) | 128
      const hex = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
      return hex.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5')
    },
  })
}

createRoot(document.getElementById('root')!).render(<App />)
