import { useCallback, useEffect, useState } from 'react'

export type AppRoute = { name: 'script' } | { name: 'characters' } | { name: 'locations' }

function parseHash(): AppRoute {
  if (location.hash.startsWith('#/characters')) return { name: 'characters' }
  if (location.hash.startsWith('#/locations')) return { name: 'locations' }
  return { name: 'script' }
}

export function useHashRoute() {
  const [route, setRoute] = useState<AppRoute>(parseHash)
  useEffect(() => {
    const onChange = () => setRoute(parseHash())
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback((name: AppRoute['name']) => {
    location.hash = `#/${name === 'script' ? 'script' : name}`
  }, [])
  return { route, navigate }
}
