import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n'
import { appConfig } from '../../config.js'
import { stageFetch } from '../api.js'
import { localizedAssetName, type AssetNameTranslations } from '../localizedAssetName.js'

type Category = { id: string; name: string; nameI18n?: AssetNameTranslations; size: number; count: number; installed: boolean }
type Pack = { id: string; version: string; name: string; nameI18n?: AssetNameTranslations; kind: 'animation' | 'pose' | 'model'; categories: Category[] }

export function StagePacksDialog({ open, onOpenChange, fetchFn = fetch, packId, packVersion, kind }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  fetchFn?: typeof fetch
  kind?: Pack['kind'] | undefined
  packId?: string | undefined
  packVersion?: string | undefined
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const [packs, setPacks] = useState<Pack[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const root = `${appConfig.apiBase.replace(/\/api\/?$/, '')}/api/stage-packs`
  const keyOf = (pack: Pack, category: Category) => `${pack.id}@${pack.version}/${category.id}`
  const packKey = (pack: Pack) => `${pack.id}@${pack.version}`
  const singlePosePack = !!packId && packs.length === 1 && packs[0]?.kind === 'pose'
  const hasSelection = packs.some((pack) => pack.kind === 'pose'
    ? (singlePosePack || selected.includes(packKey(pack))) && pack.categories.some((category) => !category.installed)
    : pack.categories.some((category) => !category.installed && selected.includes(keyOf(pack, category))))

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    setError(null)
    try {
      const response = await stageFetch<{ packs: Pack[] }>(fetchFn, `${root}${refresh ? '?refresh=1' : ''}`)
      setPacks(response.packs.filter((pack) => (!kind || pack.kind === kind)
        && (!packId || pack.id === packId) && (!packVersion || pack.version === packVersion)))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('stage.operationFailed'))
    } finally {
      setLoading(false)
    }
  }, [fetchFn, root, t, packId, packVersion, kind])

  useEffect(() => {
    if (open) {
      setSelected([])
      void load()
    }
  }, [open, load])

  const install = async () => {
    setInstalling(true)
    setError(null)
    try {
      for (const pack of packs) {
        for (const category of pack.categories) {
          const key = keyOf(pack, category)
          const chosen = pack.kind === 'pose' ? singlePosePack || selected.includes(packKey(pack)) : selected.includes(key)
          if (!chosen || category.installed) continue
          const path = [pack.id, pack.version, category.id].map(encodeURIComponent).join('/')
          await stageFetch(fetchFn, `${root}/${path}`, { method: 'POST' })
          setPacks((current) => current.map((item) => item.id === pack.id && item.version === pack.version
            ? { ...item, categories: item.categories.map((value) => value.id === category.id ? { ...value, installed: true } : value) }
            : item))
          setSelected((current) => current.filter((value) => value !== key))
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('stage.operationFailed'))
    } finally {
      setInstalling(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!installing) onOpenChange(value) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('stage.stagePacks.title')}</DialogTitle>
          <DialogDescription>{t('stage.stagePacks.description')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-5 overflow-y-auto py-2" aria-busy={loading || installing}>
          {loading && <p role="status" className="text-sm text-muted-foreground">{t('common.loading')}</p>}
          {packs.map((pack) => (
            <section key={`${pack.id}@${pack.version}`} className="space-y-2">
              <h3 className="font-medium">{localizedAssetName(pack.name, pack.nameI18n, language)} <span className="text-xs text-muted-foreground">{pack.version}</span></h3>
              {pack.kind === 'pose' ? (
                <label className="flex items-center gap-3 rounded-lg border p-3">
                  {!singlePosePack && <input type="checkbox"
                    checked={pack.categories.every((category) => category.installed) || selected.includes(packKey(pack))}
                    disabled={installing || pack.categories.every((category) => category.installed)}
                    onChange={(event) => setSelected((current) => event.target.checked
                      ? [...current, packKey(pack)] : current.filter((value) => value !== packKey(pack)))} />}
                  <span className="flex-1 text-sm">{t('stage.stagePacks.wholePack')}</span>
                  <span className="text-xs text-muted-foreground">
                    {pack.categories.every((category) => category.installed) ? t('stage.stagePacks.installed') : t('stage.stagePacks.count', {
                      count: pack.categories.reduce((total, category) => total + category.count, 0),
                      size: (pack.categories.reduce((total, category) => total + category.size, 0) / 1024 / 1024).toFixed(1),
                    })}
                  </span>
                </label>
              ) : pack.categories.map((category) => {
                const key = keyOf(pack, category)
                return (
                  <label key={key} className="flex items-center gap-3 rounded-lg border p-3">
                    <input
                      type="checkbox"
                      checked={category.installed || selected.includes(key)}
                      disabled={category.installed || installing}
                      onChange={(event) => setSelected((current) => event.target.checked
                        ? [...current, key] : current.filter((value) => value !== key))}
                    />
                    <span className="flex-1 text-sm">{localizedAssetName(category.name, category.nameI18n, language)}</span>
                    <span className="text-xs text-muted-foreground">
                      {category.installed ? t('stage.stagePacks.installed') : t('stage.stagePacks.count', {
                        count: category.count, size: (category.size / 1024 / 1024).toFixed(1),
                      })}
                    </span>
                  </label>
                )
              })}
            </section>
          ))}
          {!loading && !error && packs.length === 0 && <p className="text-sm text-muted-foreground">{t('stage.stagePacks.empty')}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={loading || installing} onClick={() => void load(true)}>{t('stage.stagePacks.refresh')}</Button>
          <Button disabled={loading || installing || !hasSelection} onClick={() => void install()}>
            {installing ? t('stage.stagePacks.downloading') : t(singlePosePack ? 'stage.stagePacks.downloadPack' : 'stage.stagePacks.download')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
