import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/index.js'
import {
  getDataRootSettings,
  pickDataRootDirectory,
  saveDataRootSettings,
  SettingsApiError,
  type DataRootSettings,
} from './api.js'

export function DataRootSettingsPanel() {
  const { t } = useTranslation()
  const id = useId()
  const [settings, setSettings] = useState<DataRootSettings | null>(null)
  const [directory, setDirectory] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    let active = true
    void getDataRootSettings().then((next) => {
      if (!active) return
      setSettings(next)
      setDirectory(next.pendingDirectory ?? next.directory)
    }).catch(() => {
      if (active) setError('settings.dataRoot.loadFailed')
    })
    return () => { active = false }
  }, [loadAttempt])

  const changeDirectory = (value: string) => {
    setDirectory(value)
    setError(null)
  }

  const pick = async () => {
    setBusy(true)
    try {
      const result = await pickDataRootDirectory()
      if (result.directory !== null) changeDirectory(result.directory)
    } catch {
      setError('settings.dataRoot.pickFailed')
    } finally {
      setBusy(false)
    }
  }

  const savedDirectory = settings?.pendingDirectory ?? settings?.directory
  const save = async (target: string) => {
    if (!settings || busy || !target || target === savedDirectory) return
    setBusy(true)
    setError(null)
    try {
      const next = await saveDataRootSettings(target)
      setSettings(next)
      setDirectory(next.pendingDirectory ?? next.directory)
    } catch (err) {
      switch (err instanceof SettingsApiError ? err.code : undefined) {
        case 'INVALID_DATA_ROOT':
          setError('settings.dataRoot.invalid')
          break
        case 'DATA_ROOT_NOT_EMPTY':
        case 'DATA_ROOT_OVERLAP':
          setError('settings.dataRoot.chooseEmpty')
          break
        default:
          setError('settings.dataRoot.saveFailed')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="space-y-2 py-4 text-sm" onSubmit={(event) => { event.preventDefault(); void save(directory) }}>
      <label className="block font-medium" htmlFor={id}>{t('settings.dataRoot.label')}</label>
      <p id={`${id}-description`} className="text-muted-foreground">{t('settings.dataRoot.description')}</p>
      {settings ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={id}
            aria-describedby={`${id}-description`}
            className="min-w-48 flex-1 font-mono"
            value={directory}
            onChange={(event) => changeDirectory(event.currentTarget.value)}
            disabled={busy}
            spellCheck={false}
          />
          {settings.canPick && (
            <Button type="button" variant="outline" onClick={() => void pick()} disabled={busy}>
              {t('settings.dataRoot.pick')}
            </Button>
          )}
          <Button type="submit" disabled={busy || !directory || directory === savedDirectory}>
            {t('common.save')}
          </Button>
        </div>
      ) : error ? (
        <Button type="button" variant="outline" onClick={() => { setError(null); setLoadAttempt((attempt) => attempt + 1) }}>
          {t('common.retry')}
        </Button>
      ) : (
        <p role="status" className="text-muted-foreground">{t('settings.loading')}</p>
      )}
      {error && <p role="alert" className="text-destructive">{t(error)}</p>}
      {settings?.migrationFailed && (
        <p role="alert" className="text-destructive">{t('settings.dataRoot.migrationFailed')}</p>
      )}
      {settings?.pendingDirectory && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div role="status" className="min-w-0 break-all text-muted-foreground">
            <p>{t('settings.dataRoot.current', { directory: settings.directory })}</p>
            {!settings.migrationFailed && <p>{t('settings.dataRoot.pending')}</p>}
          </div>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void save(settings.directory)}>
            {t('settings.dataRoot.cancel')}
          </Button>
        </div>
      )}
    </form>
  )
}
