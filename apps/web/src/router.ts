import { useCallback, useEffect, useState } from 'react'

export type StoryboardTab = 'board' | 'canvas' | 'table'

export type AppRoute =
  | { name: 'home' }
  | { name: 'scripts' }
  | { name: 'media' }
  | { name: 'scenes3d' }
  | { name: 'script'; workspaceId?: string; episodeId?: string; sceneId?: string; view?: 'paged' }
  | { name: 'storyboard'; workspaceId?: string; episodeId?: string; tab?: StoryboardTab; sceneId?: string }
  | { name: 'characters'; workspaceId?: string }
  | { name: 'locations'; workspaceId?: string }
  | { name: 'worldview'; workspaceId?: string }
  | { name: 'production'; workspaceId?: string; episodeId?: string; sceneId?: string }

const STORYBOARD_TABS: readonly StoryboardTab[] = ['board', 'canvas', 'table']
const WORKSPACE_ROUTE_NAMES = new Set(['script', 'storyboard', 'characters', 'locations', 'worldview', 'production'])

export function workspaceIdFromHash(hash = location.hash): string | null {
  const match = /^#\/scripts\/([^/?#]+)/.exec(hash.split('?')[0] ?? '')
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

function parseHash(): AppRoute {
  const parts = location.hash.split('?')
  const path = parts[0] || '#/'
  const query = parts[1]
  const paged = new URLSearchParams(query ?? '').get('view') === 'paged'
  if (path === '#/scripts') return { name: 'scripts' }
  if (path === '#/media') return { name: 'media' }
  if (path === '#/3d') return { name: 'scenes3d' }
  if (path === '#/' || path === '#' || path === '') return { name: 'home' }

  const scriptIndex = /^#\/scripts\/([^/]+)(?:\/(.*))?$/.exec(path)
  if (!scriptIndex?.[1]) return { name: 'home' }
  const workspaceId = decodeURIComponent(scriptIndex[1])
  const rest = scriptIndex[2] ?? ''
  if (!rest) return { name: 'script', workspaceId }
  if (rest === 'characters') return { name: 'characters', workspaceId }
  if (rest === 'locations') return { name: 'locations', workspaceId }
  if (rest === 'worldview') return { name: 'worldview', workspaceId }
  const production = /^production(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(rest)
  if (production) {
    return {
      name: 'production',
      workspaceId,
      ...(production[1] ? { episodeId: decodeURIComponent(production[1]) } : {}),
      ...(production[2] ? { sceneId: decodeURIComponent(production[2]) } : {}),
    }
  }
  const storyboard = /^storyboard(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(rest)
  if (storyboard) {
    const tab = STORYBOARD_TABS.find((item) => item === storyboard[2]) ?? 'board'
    return {
      name: 'storyboard',
      workspaceId,
      ...(storyboard[1] ? { episodeId: decodeURIComponent(storyboard[1]) } : {}),
      tab,
      ...(tab === 'canvas' && storyboard[3] ? { sceneId: decodeURIComponent(storyboard[3]) } : {}),
    }
  }
  const episode = /^episodes\/([^/]+)(?:\/([^/]+))?$/.exec(rest)
  if (episode?.[1]) {
    return {
      name: 'script',
      workspaceId,
      episodeId: decodeURIComponent(episode[1]),
      ...(episode[2] ? { sceneId: decodeURIComponent(episode[2]) } : {}),
      ...(paged ? { view: 'paged' as const } : {}),
    }
  }
  return { name: 'script', workspaceId, ...(paged ? { view: 'paged' as const } : {}) }
}

function buildHash(route: AppRoute): string {
  if (route.name === 'home') return '#/'
  if (route.name === 'scripts') return '#/scripts'
  if (route.name === 'media') return '#/media'
  if (route.name === 'scenes3d') return '#/3d'
  const workspaceId = route.workspaceId
  if (!workspaceId) return '#/scripts'
  const base = `#/scripts/${encodeURIComponent(workspaceId)}`
  switch (route.name) {
    case 'script':
      return route.episodeId
        ? `${base}/episodes/${encodeURIComponent(route.episodeId)}${
            route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
          }${route.view === 'paged' ? '?view=paged' : ''}`
        : `${base}${route.view === 'paged' ? '?view=paged' : ''}`
    case 'storyboard': {
      if (!route.episodeId) return `${base}/storyboard`
      const tab = route.tab ?? 'board'
      const scene = tab === 'canvas' && route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
      return `${base}/storyboard/${encodeURIComponent(route.episodeId)}/${tab}${scene}`
    }
    case 'production':
      return route.episodeId
        ? `${base}/production/${encodeURIComponent(route.episodeId)}${
            route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
          }`
        : `${base}/production`
    case 'characters':
      return `${base}/characters`
    case 'locations':
      return `${base}/locations`
    case 'worldview':
      return `${base}/worldview`
  }
}

export function useHashRoute() {
  const [route, setRoute] = useState<AppRoute>(parseHash)
  useEffect(() => {
    const onChange = () => setRoute(parseHash())
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback((next: AppRoute) => {
    const workspaceId =
      next.name === 'home' || next.name === 'scripts' || next.name === 'media' || next.name === 'scenes3d'
        ? undefined
        : next.workspaceId ?? ('workspaceId' in route ? route.workspaceId : undefined)
    const target = WORKSPACE_ROUTE_NAMES.has(next.name) && workspaceId ? { ...next, workspaceId } : next
    location.hash = buildHash(target)
    setRoute(parseHash())
  }, [route])
  return { route, navigate }
}
