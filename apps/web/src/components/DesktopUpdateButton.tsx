import { useEffect, useState } from 'react'
import { DownloadSimple, Package } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { DesktopUpdate, DesktopUpdateState } from '../../../desktop/src/update-protocol.js'
import { useTranslation } from '@/i18n/index.js'
import { IconTooltipButton } from './ui/icon-tooltip'

declare global {
  interface Window {
    dreamloomUpdate?: DesktopUpdate
  }
}

export function DesktopUpdateButton() {
  const { t } = useTranslation()
  const bridge = window.dreamloomUpdate
  const [state, setState] = useState<DesktopUpdateState>({ status: 'idle' })

  useEffect(() => {
    if (!bridge) return
    let active = true
    let receivedEvent = false
    const unsubscribe = bridge.onState((next) => {
      receivedEvent = true
      setState(next)
    })
    void bridge.getState().then((initial) => {
      if (active && !receivedEvent) setState(initial)
    }).catch(() => {})
    return () => {
      active = false
      unsubscribe()
    }
  }, [bridge])

  if (!bridge || state.status === 'idle') return null
  const { version } = state

  if (state.status === 'downloading') {
    const label = t('shell.update.downloading', { version })
    return (
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={state.percent}
        title={label}
        className="relative flex size-8 shrink-0 items-center justify-center rounded-full text-[10px] font-medium tabular-nums"
      >
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full"
          style={{
            background: `conic-gradient(var(--accent-action, var(--primary)) ${state.percent}%, var(--sidebar-border) ${state.percent}%)`,
            maskImage: 'radial-gradient(closest-side, transparent calc(100% - 2.5px), black calc(100% - 2px))',
          }}
        />
        <span aria-hidden="true">{state.percent}%</span>
      </div>
    )
  }

  const ready = state.status === 'ready'
  const label = t(ready ? 'shell.update.openInstaller' : 'shell.update.download', { version })
  return (
    <IconTooltipButton
      label={label}
      side="right"
      variant="accent"
      size="icon"
      className="rounded-full"
      onClick={() => {
        const action = ready ? bridge.openInstaller() : bridge.download()
        void action.catch(() => toast.error(t(ready ? 'shell.update.openFailed' : 'shell.update.downloadFailed')))
      }}
    >
      {ready ? <Package aria-hidden="true" /> : <DownloadSimple aria-hidden="true" />}
    </IconTooltipButton>
  )
}
