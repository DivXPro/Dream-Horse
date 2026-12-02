import { createRoot } from 'react-dom/client'
import { CanvasZoomControl } from '../../apps/web/src/production/CanvasZoomControl'
import { initI18n } from '../../apps/web/src/i18n'

const pageTitle = document.title
const i18n = await initI18n()
await i18n.changeLanguage('zh-CN')
document.title = pageTitle

export const zoomLimits = { minZoom: 0.2, maxZoom: 1.5 }

export function mountZoomControl(
  host: HTMLElement,
  onZoom: (zoom: number) => void,
  onFit: () => void,
) {
  const root = createRoot(host)
  return (zoom: number) => root.render(
    <CanvasZoomControl {...zoomLimits} zoom={zoom} onZoom={onZoom} onFit={onFit} />,
  )
}
