import { useEffect, useState } from 'react'
import { BUILT_IN_ART_STYLES } from '@dreamloom/script-core'
import type { ArtStyle, ArtStyleInput, ArtStylePatch } from '@dreamloom/script-core'
import { appConfig } from '../config.js'

async function requestStyleData<Result>(
  path: string,
  init: RequestInit | undefined,
  fetchFn: typeof fetch,
): Promise<Result> {
  const root = appConfig.apiBase.replace(/\/$/, '')
  const response = await fetchFn(`${root}${path}`, init)
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload) throw new Error(payload?.error?.message ?? `Art styles: HTTP ${response.status}`)
  return payload as Result
}

export async function getArtStyles(dramaId?: string, fetchFn: typeof fetch = fetch): Promise<ArtStyle[]> {
  const path = dramaId ? `/dramas/${encodeURIComponent(dramaId)}/art-styles` : '/art-styles'
  const { styles } = await requestStyleData<{ styles: ArtStyle[] }>(`${path}?includeArchived=1`, undefined, fetchFn)
  if (!Array.isArray(styles)) throw new Error('Invalid art style library response')
  return styles
}

export async function saveArtStyle(input: ArtStyleInput): Promise<ArtStyle> {
  const { style } = await requestStyleData<{ style: ArtStyle }>('/art-styles', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }, fetch)
  return style
}

export async function patchArtStyle(id: string, patch: ArtStylePatch): Promise<ArtStyle> {
  const { style } = await requestStyleData<{ style: ArtStyle }>(`/art-styles/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
  }, fetch)
  return style
}

export function useArtStyles(dramaId?: string, enabled = true, fetchFn?: typeof fetch): readonly ArtStyle[] {
  const [loaded, setLoaded] = useState<{ dramaId: string | undefined; styles: ArtStyle[] }>()
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void getArtStyles(dramaId, fetchFn).then(
      (styles) => { if (!cancelled) setLoaded({ dramaId, styles }) },
      () => {},
    )
    return () => { cancelled = true }
  }, [dramaId, enabled, fetchFn])
  return loaded && loaded.dramaId === dramaId ? loaded.styles : BUILT_IN_ART_STYLES
}
