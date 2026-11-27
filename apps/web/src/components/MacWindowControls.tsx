import { cn } from '@/lib/utils'
import type { MacWindowControls as MacWindowControlsBridge } from '../../../desktop/src/window-chrome-protocol.js'

declare global {
  interface Window {
    dreamloomMacWindowControls?: MacWindowControlsBridge
  }
}

const controlStyles = [
  { action: 'close', label: 'Close window', color: 'bg-[#ff5f57]' },
  { action: 'minimize', label: 'Minimize window', color: 'bg-[#febc2e]' },
  { action: 'toggleFullScreen', label: 'Toggle full screen', color: 'bg-[#28c840]' },
] as const

export function MacWindowControls({ controls }: { controls: MacWindowControlsBridge }) {
  return (
    <div
      role="group"
      aria-label="Window controls"
      className="mac-window-drag-region mb-6 flex h-10 w-11 shrink-0 items-center justify-center gap-1.5"
      data-mac-window-controls
    >
      {controlStyles.map(({ action, label, color }) => (
        <button
          key={action}
          type="button"
          aria-label={label}
          title={label}
          onClick={() => void controls[action]().catch(() => {})}
          className={cn(
            'size-2.5 rounded-full transition-[filter] duration-150 hover:brightness-110 active:brightness-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
            color,
          )}
        />
      ))}
    </div>
  )
}
