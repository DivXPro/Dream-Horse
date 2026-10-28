import type { ReactNode } from 'react'

export function HoverScrollText({ children }: { children: ReactNode }) {
  return (
    <span className="dl-hover-scroll">
      <span className="dl-hover-scroll-text">{children}</span>
    </span>
  )
}
