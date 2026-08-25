import { useCallback, useEffect, useState } from 'react'

export type AppRoute =
  | { name: 'script'; episodeId?: string; sceneId?: string }
  | { name: 'characters' }
  | { name: 'locations' }

function parseHash(): AppRoute {
  if (location.hash.startsWith('#/characters')) return { name: 'characters' }
  if (location.hash.startsWith('#/locations')) return { name: 'locations' }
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

export function useHashRoute() {
  const [route, setRoute] = useState<AppRoute>(parseHash)
  useEffect(() => {
    const onChange = () => setRoute(parseHash())
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback(
    (name: AppRoute['name'], episodeId?: string, sceneId?: string) => {
      location.hash =
        name === 'script' && episodeId
          ? `#/script/${encodeURIComponent(episodeId)}${sceneId ? `/${encodeURIComponent(sceneId)}` : ''}`
          : `#/${name === 'script' ? 'script' : name}`
      // jsdom fires hashchange asynchronously; update state eagerly so callers
      // observe the new route in the same act() cycle.
      setRoute(parseHash())
    },
    [],
  )
  return { route, navigate }
}
