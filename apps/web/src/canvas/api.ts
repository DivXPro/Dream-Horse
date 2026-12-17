import { appConfig } from '../config.js'
import { UiError } from '../i18n/ui-error.js'

export type CanvasSummary = { id: string; name: string; createdAt: number }

const apiBase = appConfig.apiBase.replace(/\/$/, '')

export async function listCanvases(signal: AbortSignal): Promise<CanvasSummary[]> {
  const response = await fetch(`${apiBase}/canvas`, { signal })
  if (!response.ok) throw new UiError('common.error')
  const { canvases } = await response.json() as { canvases: CanvasSummary[] }
  return canvases
}

export async function saveCanvasName(name: string, id: string | undefined): Promise<CanvasSummary> {
  const path = id ? `/dramas/${encodeURIComponent(id)}` : '/canvas'
  const response = await fetch(`${apiBase}${path}`, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) throw new UiError('canvas.saveFailed')
  return await response.json() as CanvasSummary
}
