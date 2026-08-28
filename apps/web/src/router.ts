import { useCallback, useEffect, useState } from 'react'

export type StoryboardTab = 'board' | 'canvas' | 'table'

export type AppRoute =
  | { name: 'script'; episodeId?: string; sceneId?: string }
  | { name: 'storyboard'; episodeId?: string; tab?: StoryboardTab; sceneId?: string }
  | { name: 'characters' }
  | { name: 'locations' }

const STORYBOARD_TABS: readonly StoryboardTab[] = ['board', 'canvas', 'table']

function parseHash(): AppRoute {
  if (location.hash.startsWith('#/characters')) return { name: 'characters' }
  if (location.hash.startsWith('#/locations')) return { name: 'locations' }
  const storyboard = /^#\/storyboard(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(location.hash)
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
  const match = /^#\/script\/([^/]+)(?:\/([^/]+))?$/.exec(location.hash)
  if (match?.[1]) {
    return {
      name: 'script',
      episodeId: decodeURIComponent(match[1]),
      ...(match[2] ? { sceneId: decodeURIComponent(match[2]) } : {}),
    }
  }
  return { name: 'script' }
}

function buildHash(route: AppRoute): string {
  switch (route.name) {
    case 'script':
      return route.episodeId
        ? `#/script/${encodeURIComponent(route.episodeId)}${
            route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
          }`
        : '#/script'
    case 'storyboard': {
      if (!route.episodeId) return '#/storyboard'
      const tab = route.tab ?? 'board'
      const scene = tab === 'canvas' && route.sceneId ? `/${encodeURIComponent(route.sceneId)}` : ''
      return `#/storyboard/${encodeURIComponent(route.episodeId)}/${tab}${scene}`
    }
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
