import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '@/components/ui/select'
import { useTranslation } from '@/i18n/index.js'
import { getMagpieCatalog } from './api.js'
import type { MagpieCatalog, ProviderKeySource } from './api.js'

export function MagpieCatalogPicker({
  baseUrl,
  keySource,
  keyDirty,
  value,
  onSelect,
}: {
  baseUrl: string | null
  keySource: ProviderKeySource
  keyDirty: boolean
  value: string
  onSelect: (model: string) => void
}) {
  const { t } = useTranslation()
  const [catalog, setCatalog] = useState<MagpieCatalog | null>(null)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setCatalog(null)
    void getMagpieCatalog(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setCatalog(next)
      })
      .catch(() => {
        if (!controller.signal.aborted) setCatalog({ status: 'error', models: [] })
      })
    return () => controller.abort()
  }, [baseUrl, keySource, refresh, keyDirty])

  const entries = catalog?.models ?? []
  const groups = entries.filter(({ id }) => id.startsWith('group/'))
  const models = entries.filter(({ id }) => !id.startsWith('group/'))
  const selected = entries.find(({ id }) => id === value)
  const status = catalog?.status === 'ready' && catalog.models.length === 0 ? 'empty' : catalog?.status ?? 'checking'
  const label = t('settings.magpie.pick')

  return (
    <div className="min-w-0 space-y-2 sm:col-span-2">
      <div className="flex flex-wrap items-center gap-x-2">
        <span className="text-xs text-muted-foreground" role="status">{t(`settings.magpie.${status}`)}</span>
        <Button type="button" variant="ghost" size="sm" disabled={!catalog} onClick={() => setRefresh((count) => count + 1)}>
          {t('settings.magpie.refresh')}
        </Button>
      </div>
      {catalog?.status === 'ready' && catalog.models.length > 0 && (
        <Select value={selected?.id ?? null} onValueChange={(next) => { if (next) onSelect(next) }}>
          <SelectTrigger aria-label={label} className="w-full">
            <span className="min-w-0 flex-1 truncate text-left">{selected?.name ?? label}</span>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {[
              { key: 'settings.magpie.groups', entries: groups },
              { key: 'settings.magpie.models', entries: models },
            ].map(({ key, entries }) => entries.length > 0 && (
              <SelectGroup key={key}>
                <SelectLabel>{t(key)}</SelectLabel>
                {entries.map(({ id, name }) => (
                  <SelectItem key={id} value={id}>{name === id ? id : `${name} (${id})`}</SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}
