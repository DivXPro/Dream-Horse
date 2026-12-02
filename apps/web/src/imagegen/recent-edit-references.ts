import { ImageGenApiError } from './api.js'

type RecentImageEditReference = { assetId: string; title?: string }

export async function loadRecentImageEditReferences(
  config: { baseUrl: string; dramaId: string; fetchFn?: typeof fetch | undefined },
  signal: AbortSignal,
): Promise<RecentImageEditReference[]> {
  const root = config.baseUrl.replace(/\/+$/, '')
  const response = await (config.fetchFn ?? fetch)(`${root}/dramas/${encodeURIComponent(config.dramaId)}/image-gen/recent-edit-references`, { signal })
  if (!response.ok) {
    throw new ImageGenApiError('HTTP_ERROR', `image-gen request failed with status ${response.status}`, response.status)
  }
  const payload = await response.json() as { references: RecentImageEditReference[] }
  return Array.isArray(payload.references) ? payload.references : []
}
