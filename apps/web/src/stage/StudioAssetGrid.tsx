import { useEffect, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Cube, PersonArmsSpread, PersonSimpleRun, Play, Plugs, UploadSimple } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n'
import { blobUrl, type StudioAsset } from './studioAssets.js'
import type { StageApiOptions } from './api.js'
import { sceneCardClass } from './StageSceneCard.js'

export const assetIcons = { model: Cube, pose: PersonArmsSpread, animation: PersonSimpleRun }
export const originOf = (entry: StudioAsset) => entry.pack ? 'plugin' : entry.studioOrigin === 'file' ? 'file' : 'created'

function Thumbnail({ entry, options }: { entry: StudioAsset; options: StageApiOptions }) {
  const ref = useRef<HTMLDivElement>(null)
  const [generated, setGenerated] = useState<string>()
  const [failed, setFailed] = useState(false)
  const { baseUrl, dramaId, fetchFn = fetch } = options
  const urlForImage = entry.thumbnailId ? blobUrl(options, entry.thumbnailId) : generated
  useEffect(() => {
    if (entry.thumbnailId || !window.IntersectionObserver) return
    const abort = new AbortController()
    let url: string | undefined
    const observer = new IntersectionObserver(([item]) => {
      if (!item?.isIntersecting) return
      observer.disconnect()
      void (async () => {
        const { thumbnail } = await import('./studioThumbnails.js')
        const image = await thumbnail(entry, async () => {
          if (entry.kind === 'pose' || !entry.blobId) throw new Error('No binary asset')
          const response = await fetchFn(blobUrl({ baseUrl, dramaId }, entry.blobId), { signal: abort.signal })
          if (!response.ok) throw new Error('Asset unavailable')
          return response.arrayBuffer()
        }, abort.signal)
        if (!image || abort.signal.aborted) return
        url = URL.createObjectURL(image)
        setGenerated(url)
      })().catch(() => {})
    })
    observer.observe(ref.current!)
    return () => {
      observer.disconnect()
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [entry, baseUrl, dramaId, fetchFn])
  const Icon = assetIcons[entry.kind]
  return (
    <div ref={ref} className="stage-card-studio relative grid aspect-[5/3] place-items-center overflow-hidden">
      {urlForImage && !failed
        ? <img src={urlForImage} loading="lazy" alt="" onError={() => setFailed(true)}
            className="absolute inset-0 size-full object-contain p-2 motion-safe:transition-transform group-hover/asset:scale-105" />
        : <Icon weight="duotone" className="size-14 text-slate-600/75 dark:text-slate-200/80" />}
      {entry.kind === 'animation' && <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-1 text-[11px] text-white tabular-nums">
        <Play weight="fill" />{Number(entry.duration || 0).toFixed(1)} s
      </span>}
    </div>
  )
}

export function StudioAssetGrid({ entries, label, options, disabled, preview, transfer }: {
  entries: StudioAsset[]
  label: string
  options: StageApiOptions
  disabled: boolean
  preview: (asset: StudioAsset) => void
  transfer: (asset: StudioAsset) => void
}) {
  const { t } = useTranslation()
  const [limit, setLimit] = useState(24)
  const global = options.dramaId === 'global'
  return <>
    <div role="list" aria-label={label} className="catalog-card-grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
      {entries.slice(0, limit).map(entry => {
        const origin = originOf(entry)
        const source = entry.pack ? [entry.pack.name, entry.pack.category?.name].filter(Boolean).join(' · ')
          : t(`stage.views.global.${origin}`)
        const SourceIcon = entry.pack ? Plugs : origin === 'file' ? UploadSimple : assetIcons[entry.kind]
        const ariaKey = entry.kind === 'model'
          ? global ? 'importModelAria' : 'publishModelAria'
          : global ? 'importAssetAria' : 'publishAssetAria'
        return <article role="listitem" key={entry.id} className={sceneCardClass + ' group/asset transition-shadow hover:shadow-md'}>
          <button type="button" className="block w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            aria-label={t('stage.views.global.preview', { name: entry.name })} onClick={() => preview(entry)}>
            <Thumbnail entry={entry} options={options} />
            <span title={entry.name} className="block truncate px-3 pt-3 text-sm font-semibold">{entry.name}</span>
          </button>
          <div className="flex items-center justify-between gap-1 px-3 pt-1 pb-2.5">
            <span title={source} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <SourceIcon aria-hidden className="size-3.5 shrink-0" /><span className="truncate">{source}</span>
            </span>
            <Button size="sm" variant="ghost" disabled={disabled} aria-label={t(`stage.views.global.${ariaKey}`, { name: entry.name })}
              title={t(global ? 'stage.views.global.importToDrama' : 'stage.views.global.publishToGlobal')}
              className="h-7 shrink-0 gap-1 px-1.5 text-xs" onClick={() => transfer(entry)}>
              {global ? <ArrowDownLeft /> : <ArrowUpRight />}
              {t(global ? 'stage.views.global.importAction' : 'stage.views.global.publishConfirm')}
            </Button>
          </div>
        </article>
      })}
    </div>
    {limit < entries.length && <Button variant="outline" size="sm" className="mx-auto mt-4 flex"
      onClick={() => setLimit(limit + 24)}>{t('stage.views.global.more')}</Button>}
  </>
}
