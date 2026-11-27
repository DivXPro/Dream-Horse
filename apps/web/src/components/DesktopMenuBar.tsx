import { useEffect, useState } from 'react'
import type { WindowChrome, WindowMenuItem } from '../../../desktop/src/window-chrome-protocol.js'

declare global {
  interface Window {
    dreamloomWindowChrome?: WindowChrome
  }
}

export function DesktopMenuBar({ chrome }: { chrome: WindowChrome }) {
  const [items, setItems] = useState<WindowMenuItem[]>([])

  useEffect(() => {
    let mounted = true
    void chrome.listMenu().then((items) => {
      if (mounted) setItems(items)
    }).catch(() => {})
    return () => { mounted = false }
  }, [chrome])

  return (
    <nav aria-label="DreamHorse" className="desktop-menu-bar">
      {items.map(({ index, label }) => (
        <button
          key={index}
          type="button"
          aria-haspopup="menu"
          className="h-full shrink-0 px-2.5 text-xs hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:-outline-offset-2"
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect()
            void chrome.openMenu(index, left, bottom).catch(() => {})
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  )
}
