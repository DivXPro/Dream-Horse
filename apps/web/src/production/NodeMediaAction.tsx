import type { ReactNode } from 'react'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'

export function NodeMediaAction({ label, testId, onClick, children }: {
  label: string
  testId: string
  onClick(): void
  children: ReactNode
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
      <IconTooltipButton
        label={label}
        size="icon"
        data-testid={testId}
        className="nodrag pointer-events-none size-14 rounded-full border-white/20! bg-black/40! text-white! opacity-0 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-[opacity,scale,background-color] duration-150 ease-out group-hover/flow:pointer-events-auto group-hover/flow:opacity-100 hover:scale-105 hover:bg-black/60! focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-white/40"
        onClick={(event) => {
          event.stopPropagation()
          onClick()
        }}
      >
        {children}
      </IconTooltipButton>
    </div>
  )
}
