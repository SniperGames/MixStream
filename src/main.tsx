import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

const viewport = window.visualViewport
if (viewport && navigator.maxTouchPoints > 0) {
  const documentRoot = document.documentElement
  const fitTouchViewport = () => {
    // Android's desktop mode can ignore the viewport tag and shrink a wide page onto the phone.
    const visibleWidth = Math.max(280, Math.round(viewport.width * viewport.scale))
    const ratio = documentRoot.clientWidth / visibleWidth
    const zoom = ratio > 1.05 ? String(ratio) : '1'
    if (documentRoot.style.getPropertyValue('--layout-zoom') !== zoom) {
      documentRoot.style.setProperty('--layout-zoom', zoom)
    }
  }
  fitTouchViewport()
  viewport.addEventListener('resize', fitTouchViewport)
}

createRoot(document.getElementById('root')!).render(<App />)
