import { useCallback, useEffect, useState } from 'react'

export type StoryboardTab = 'board' | 'canvas' | 'table'

export type AppRoute =
  | { name: 'portal' }
  | { name: 'portal-scripts' }
  | { name: 'script'; episodeId?: string; sceneId?: string; view?: 'paged' }
  | { name: 'storyboard'; episodeId?: string; tab?: StoryboardTab; sceneId?: string }
  | { name: 'characters' }
  | { name: 'locations' }
  | { name: 'production'; episodeId?: string; sceneId?: string }

const STORYBOARD_TABS: readonly StoryboardTab[] = ['board', 'canvas', 'table']

function parseHash(): AppRoute {
  const parts = location.hash.split('?')
  const path = parts[0] || '#/'
  const query = parts[1]
  const paged = new URLSearchParams(query ?? '').get('view') === 'paged'
  if (path === '#/portal/scripts') return { name: 'portal-scripts' }
  if (path === '#/portal' || path === '#/' || path === '#') return { name: 'portal' }
  if (path.startsWith('#/characters')) return { name: 'characters' }
  if (path.startsWith('#/locations')) return { name: 'locations' }
  const production = /^#\/production(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path)
  if (production) {
    return {
      name: 'production',
      ...(production[1] ? { episodeId: decodeURIComponent(production[1]) } : {}),
      ...(production[2] ? { sceneId: decodeURIComponent(production[2]) } : {}),
    }
  }
  const storyboard = /^#\/storyboard(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path)
  if (storyboard) {
    const tab = STORYBOARD_TABS.find((item) => item === storyboard[2]) ?? 'board'
    return {
      name: 'storyboard',
      ...(storyboard[1] ? { episodeId: decodeURIComponent(storyboard[1]) } : {}),
      tab,
      // The scene segment is only meaningful on the canvas tab.
      ...(tab === 'canvas' && storyboard[3] ? { sceneId: decodeURIComponent(storyboard[3]) } : {}),
    }
  }
  const match = /^#\/script\/([^/]+)(?:\/([^/]+))?$/.exec(path)
  if (match?.[1]) {
    return {
      name: 'script',
      episodeId: decodeURIComponent(match[1]),
      ...(match[2] ? { sceneId: decodeURIComponent(match[2]) } : {}),
      ...(paged ? { view: 'paged' as const } : {}),
    }
  }
  return { name: 'script', ...(paged ? { view: 'paged' as const } : {}) }
}

function buildHash(route: AppRoute): string {
  switch (route.name) {
    case 'portal':
      return '#/portal'
    case 'portal-scripts':
      return '#/portal/scripts'
    case 'script':
      return route.episodeId
        ? `#/script/${encodeURIComponent(route.episodeId)}${
            route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
          }${route.view === 'paged' ? '?view=paged' : ''}`
        : `#/script${route.view === 'paged' ? '?view=paged' : ''}`
    case 'storyboard': {
      if (!route.episodeId) return '#/storyboard'
      const tab = route.tab ?? 'board'
      const scene = tab === 'canvas' && route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
      return `#/storyboard/${encodeURIComponent(route.episodeId)}/${tab}${scene}`
    }
    case 'production':
      return route.episodeId
        ? `#/production/${encodeURIComponent(route.episodeId)}${
            route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
          }`
        : '#/production'
    default:
      return `#/${route.name}`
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
    location.hash = buildHash(next)
    // jsdom fires hashchange asynchronously; update state eagerly so callers
    // observe the new route in the same act() cycle.
    setRoute(parseHash())
  }, [])
  return { route, navigate }
}
