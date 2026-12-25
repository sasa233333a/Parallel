import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { desktop } from './desktop.ts'

createRoot(document.getElementById('root')!).render(<App />)
if (import.meta.env.PROD && !desktop().info?.localOnly && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {})
  })
}
