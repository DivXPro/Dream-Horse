import { useEffect, useEffectEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { authorizeLibTV, disconnectLibTV, getProviderSettings, type ProviderSettingsResponse } from './api.js'

export function useLibTVAuthorization(onSettingsChange: (settings: ProviderSettingsResponse) => void) {
  const { t } = useTranslation()
  const [flow, setFlow] = useState<Awaited<ReturnType<typeof authorizeLibTV>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const authorized = useEffectEvent((settings: ProviderSettingsResponse) => {
    onSettingsChange(settings)
    setFlow(null)
  })
  const expired = useEffectEvent(() => {
    setError(t('settings.libtv.expired'))
    setFlow(null)
  })

  useEffect(() => {
    if (!flow) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      if (Date.now() >= flow.expiresAt) {
        expired()
        return
      }
      try {
        const settings = await getProviderSettings(undefined, controller.signal)
        if (controller.signal.aborted) return
        if (settings.modules.videoGen.providers.some(({ id, oauthConnected }) => id === 'libtv' && oauthConnected)) {
          authorized(settings)
          return
        }
      } catch {
        if (controller.signal.aborted) return
      }
      timer = setTimeout(() => void poll(), document.hidden ? 5_000 : 1_000)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [flow])

  async function changeConnection(action: 'authorize' | 'disconnect') {
    setBusy(true)
    setError(null)
    setFlow(null)
    try {
      if (action === 'disconnect') {
        onSettingsChange(await disconnectLibTV())
      } else {
        const next = await authorizeLibTV()
        setFlow(next)
        window.open(next.authorizeUrl, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      setError(errorText(err, t))
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, flow, changeConnection }
}

export function LibTVAuthorization({ connection, connected, managed }: {
  connection: ReturnType<typeof useLibTVAuthorization>
  connected: boolean
  managed: boolean
}) {
  const { t } = useTranslation()
  if (managed) return <p className="text-sm">{t('settings.libtv.managed')}</p>
  const { busy, error, flow, changeConnection } = connection
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {connected && <span className="text-sm" role="status">{t('settings.libtv.connected')}</span>}
        {flow && <span className="text-sm" role="status">{t('settings.libtv.waiting')}</span>}
        <Button
          type="button"
          size="sm"
          variant={connected || flow ? 'outline' : 'default'}
          disabled={busy}
          onClick={() => void changeConnection(connected ? 'disconnect' : 'authorize')}
        >
          {t(connected ? 'settings.libtv.disconnect' : flow ? 'common.retry' : 'settings.libtv.authorize')}
        </Button>
      </div>
      {flow && (
        <a className="inline-block text-xs underline" href={flow.authorizeUrl} target="_blank" rel="noreferrer">
          {t('settings.libtv.openBrowser')}
        </a>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  )
}
