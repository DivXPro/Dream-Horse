import { useSyncExternalStore } from 'react'
import { Clapperboard, MapPin, PenLine, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { ScriptView } from '../views/ScriptView.js'
import { CharactersView } from '../views/CharactersView.js'
import { LocationsView } from '../views/LocationsView.js'
import { ProductionView } from '../views/ProductionView.js'
import { PiChat } from '../agent/PiChat.js'
import { Toaster } from './ui/sonner.js'
import { ThemeToggle } from './ThemeToggle.js'

type RailItem = {
  // The rail only links top-level sections; storyboard stays inside 写作.
  name: 'script' | 'characters' | 'locations' | 'production'
  label: string
  icon: typeof PenLine
  count?: number
}

/**
 * The app shell: a left icon rail （写作/人物/场地/制片） plus the routed main view.
 * Entity badge counts subscribe to the entity store so writes update live.
 */
export function AppShell() {
  const { route, navigate } = useHashRoute()
  const { entityStore } = useAppRuntime()
  const characterCount = useSyncExternalStore(
    entityStore.subscribe,
    () => entityStore.getCharacters().length,
  )
  const locationCount = useSyncExternalStore(
    entityStore.subscribe,
    () => entityStore.getLocations().length,
  )

  const items: RailItem[] = [
    { name: 'script', label: '写作', icon: PenLine },
    { name: 'characters', label: '人物', icon: Users, count: characterCount },
    { name: 'locations', label: '场地', icon: MapPin, count: locationCount },
    { name: 'production', label: '制片', icon: Clapperboard },
  ]

  return (
    <div className="flex h-screen bg-background text-foreground">
      <nav className="flex w-16 flex-col items-center gap-1 border-r border-border py-3">
        {items.map((item) => {
          // The storyboard routes live inside the writing view.
          const active =
            item.name === 'script'
              ? route.name === 'script' || route.name === 'storyboard'
              : route.name === item.name
          const Icon = item.icon
          return (
            <button
              key={item.name}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => navigate({ name: item.name })}
              className={cn(
                'flex w-14 flex-col items-center gap-0.5 rounded-lg px-1 py-2 text-xs',
                active
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon className="size-5" />
              <span>
                {item.label}
                {item.count !== undefined ? ` ${item.count}` : ''}
              </span>
            </button>
          )
        })}
        <div className="mt-auto">
          <ThemeToggle />
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto">
        {(route.name === 'script' || route.name === 'storyboard') && <ScriptView />}
        {route.name === 'characters' && <CharactersView />}
        {route.name === 'locations' && <LocationsView />}
        {route.name === 'production' && <ProductionView />}
      </main>
      <PiChat />
      <Toaster />
    </div>
  )
}
