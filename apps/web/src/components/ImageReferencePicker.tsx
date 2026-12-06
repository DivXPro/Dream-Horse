import { useCallback, useRef, useState } from 'react'
import {
  ArrowUpRight, CaretRight, Eye, FilmStrip, Folder, Image as ImageIcon,
  ImageBroken, Images, Package, Park, Plus, Users, VideoCamera, X,
} from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { ReferencePicker, ReferencePickerCard } from './ReferencePicker.js'
import type {
  ReferenceFolder, ReferenceGroup, ReferenceImage, ReferenceSource,
} from '../imagegen/reference-catalog.js'

type FolderPath = readonly ReferenceFolder[]
type Source = ReferenceSource | 'nearby'
type SearchScope = 'location' | 'source' | 'drama'

type ImageReferencePickerProps = {
  contextLabel: string
  originalAssetId: string
  images: readonly ReferenceImage[]
  nearby: readonly ReferenceGroup[]
  defaultPaths?: Partial<Record<ReferenceSource, FolderPath>>
  assetUrl: (assetId: string) => string
  references: readonly ReferenceImage[]
  limit: number
  mode?: 'sketch'
  mediaStatus?: 'loading' | 'error' | 'ready'
  onRetryMedia?: () => void
  onConfirm: (refs: ReferenceImage[]) => void
  onClose: () => void
}

const sources = [
  ['nearby', Images], ['storyboard', FilmStrip], ['character', Users], ['set', Park], ['prop', Package],
  ['production', VideoCamera], ['media', ImageIcon],
] as const
const scopes = ['location', 'source', 'drama'] as const
const defaultSearchScopes: Partial<Record<Source, SearchScope>> = { nearby: 'drama', set: 'source', prop: 'source' }

function underPath(path: FolderPath, parent: FolderPath) {
  return parent.every((folder, index) => folder.id === path[index]?.id)
}

function matches(image: ReferenceImage, keyword: string, sourceLabel: string) {
  return [image.title, image.detail, sourceLabel, ...image.path.map(({ label }) => label)]
    .some((label) => label?.toLocaleLowerCase().includes(keyword))
}

function Thumbnail({
  src,
  large = false,
  onUnavailable,
}: {
  src: string | undefined
  large?: boolean
  onUnavailable?: () => void
}) {
  const { t } = useTranslation()
  const [failedSrc, setFailedSrc] = useState<string>()
  const unavailable = !src || src === failedSrc
  return (
    <span className="relative flex size-full items-center justify-center overflow-hidden bg-muted">
      {unavailable ? (
        <span
          className="flex flex-col items-center gap-1 px-2 text-center text-xs text-muted-foreground"
          role="img"
          aria-label={t('imageReferences.unavailable')}
        >
          <ImageBroken className={large ? 'size-7' : 'size-4'} aria-hidden="true" />
          {large && <span>{t('imageReferences.unavailable')}</span>}
        </span>
      ) : (
        <img
          src={src}
          alt=""
          loading={large ? 'eager' : 'lazy'}
          onError={() => {
            setFailedSrc(src)
            onUnavailable?.()
          }}
          className={cn('size-full', large ? 'object-contain' : 'object-cover')}
        />
      )}
    </span>
  )
}

export function ImageReferencePicker({
  contextLabel, originalAssetId, images, nearby, defaultPaths, assetUrl, references, limit,
  mode, mediaStatus = 'ready', onRetryMedia, onConfirm, onClose,
}: ImageReferencePickerProps) {
  const { t } = useTranslation()
  const sketch = mode === 'sketch'
  const searchLabel = t(sketch ? 'shotSketch.search' : 'imageReferences.search')
  const [source, setSource] = useState<Source>('nearby')
  const [paths, setPaths] = useState<Partial<Record<ReferenceSource, FolderPath>>>({})
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SearchScope>('drama')
  const [preview, setPreview] = useState<ReferenceImage>()
  const [brokenAssets, setBrokenAssets] = useState<ReadonlySet<string>>(() => new Set())
  const [draft, setDraft] = useState(() => {
    const valid = references.filter((image) => image.assetId !== originalAssetId)
    return [...new Map(valid.map((image) => [image.assetId, image])).values()]
  })
  const searchInput = useRef<HTMLInputElement>(null)
  const browserPane = useRef<HTMLElement>(null)
  const previewTrigger = useRef<HTMLButtonElement>(null)
  const focusPreview = useCallback((button: HTMLButtonElement | null) => {
    button?.focus({ preventScroll: true })
  }, [])

  const labelFor = (id: Source) => t(`imageReferences.source.${id}`)
  const selected = new Set(draft.map((image) => image.assetId))
  const previewSelected = preview !== undefined && selected.has(preview.assetId)
  const full = draft.length >= limit
  const hasBrokenSelection = draft.some((image) => brokenAssets.has(image.assetId))
  const keyword = query.trim().toLocaleLowerCase()
  const catalogSource = source === 'nearby' ? undefined : source
  const path = catalogSource ? paths[catalogSource] ?? defaultPaths?.[catalogSource] ?? [] : []
  const here = images.filter((image) => image.source === catalogSource && underPath(image.path, path))
  const folders = new Map<string, ReferenceFolder>()
  for (const image of here) {
    const child = image.path[path.length]
    if (child && !folders.has(child.id)) folders.set(child.id, child)
  }
  const visibleFolders = keyword ? [] : [...folders.values()]

  const showNearby = source === 'nearby' && (!keyword || scope !== 'drama')
  const searchPool = scope === 'drama' ? images : scope === 'source'
    ? images.filter((image) => image.source === catalogSource)
    : here
  const matching = keyword
    ? searchPool.filter((image) => matches(image, keyword, labelFor(image.source)))
    : here.filter((image) => image.path.length === path.length)
  const groups = showNearby
    ? nearby.map((group) => ({
        ...group,
        items: group.items.filter((image) => !keyword || matches(image, keyword, labelFor(image.source))),
      })).filter((group) => group.items.length > 0)
    : []
  const hasNearbyChoices = groups.some((group) => group.items.some((image) => image.assetId !== originalAssetId))
  const showMediaStatus = source === 'media' || (!!keyword && scope === 'drama')
  const scopeItems = scopes.map((value) => ({ value, label: t(`imageReferences.scope.${value}`) }))

  function navigate(nextSource: Source, nextPath?: FolderPath) {
    setSource(nextSource)
    if (nextSource !== 'nearby' && nextPath) {
      setPaths((current) => ({ ...current, [nextSource]: nextPath }))
    }
    setQuery('')
    setScope(defaultSearchScopes[nextSource] ?? 'location')
    setPreview(undefined)
    if (browserPane.current) browserPane.current.scrollTop = 0
  }

  function jumpFromPreview(image: ReferenceImage) {
    navigate(image.source, image.path)
    requestAnimationFrame(() => searchInput.current?.focus())
  }

  function toggleImage(image: ReferenceImage) {
    if (image.assetId === originalAssetId) return
    setDraft((current) => {
      if (current.some((ref) => ref.assetId === image.assetId)) {
        return current.filter((ref) => ref.assetId !== image.assetId)
      }
      if (sketch) return [image]
      return current.length < limit ? [...current, image] : current
    })
  }

  function markAssetBroken(assetId: string) {
    setBrokenAssets((current) => current.has(assetId) ? current : new Set([...current, assetId]))
  }

  function renderGrid(items: readonly ReferenceImage[], childFolders: readonly ReferenceFolder[] = [], showLocation = false) {
    const seen = new Set<string>()
    return (
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]">
        {childFolders.map((folder) => (
          <li key={`folder:${folder.id}`} className="min-w-0">
            <ReferencePickerCard
              title={folder.label}
              onSelect={() => navigate(source, [...path, folder])}
              thumbnail={(
                <span className="grid size-full place-items-center bg-muted text-muted-foreground">
                  <Folder className="size-8" weight="duotone" aria-hidden />
                </span>
              )}
            />
          </li>
        ))}
        {items.map((image) => {
          if (seen.has(image.assetId)) return null
          seen.add(image.assetId)
          const original = image.assetId === originalAssetId
          const checked = selected.has(image.assetId)
          const broken = brokenAssets.has(image.assetId)
          const showDetails = image.source !== 'storyboard'
          return (
            <li key={image.assetId} className="relative min-w-0">
              <ReferencePickerCard
                title={image.title}
                description={original ? t('imageReferences.original') : showDetails ? image.detail : undefined}
                selected={checked}
                disabled={original || broken || (full && !sketch && !checked)}
                onSelect={() => toggleImage(image)}
                thumbnail={<Thumbnail src={assetUrl(image.assetId)} onUnavailable={() => markAssetBroken(image.assetId)} />}
              >
                {showDetails && original && <span className="text-[11px] text-muted-foreground">{t('imageReferences.original')}</span>}
                {showDetails && image.detail && (
                  <span className="line-clamp-2 text-[11px] font-normal text-muted-foreground">{image.detail}</span>
                )}
                {showDetails && showLocation && (
                  <span className="line-clamp-1 text-[11px] font-normal text-muted-foreground">
                    {[labelFor(image.source), ...image.path.map(({ label }) => label)].join(' / ')}
                  </span>
                )}
              </ReferencePickerCard>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('imageReferences.preview', { title: image.title })}
                className="absolute end-2 top-2 bg-background/90 hover:bg-background"
                onClick={(event) => {
                  previewTrigger.current = event.currentTarget
                  setPreview(image)
                }}
              >
                <Eye aria-hidden="true" />
              </Button>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <ReferencePicker
        title={t(sketch ? 'shotSketch.choose' : 'imageReferences.title')}
        description={sketch ? contextLabel : t('imageReferences.context', { label: contextLabel })}
        sourceLabel={t('imageReferences.sources')}
        sources={sources.map(([id, icon]) => ({ id, icon, label: labelFor(id) }))}
        source={source}
        onSourceChange={navigate}
        browser={(
          <div className={cn('min-h-0 min-w-0 flex-1 flex-col', preview ? 'hidden lg:flex' : 'flex')}>
            <div className="flex flex-col gap-2 border-b p-3">
              <nav aria-label={t('imageReferences.location')} className="flex flex-wrap items-center gap-0.5 text-xs">
                {path.length === 0 ? (
                  <span className="px-2 font-medium" aria-current="location">{labelFor(source)}</span>
                ) : (
                  <Button variant="ghost" size="xs" onClick={() => navigate(source, [])}>{labelFor(source)}</Button>
                )}
                {path.map((folder, index) => (
                  <span key={`${index}:${folder.id}`} className="inline-flex max-w-full items-center gap-0.5">
                    <CaretRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                    {index === path.length - 1 ? (
                      <span aria-current="location" className="min-w-0 truncate px-2 font-medium">{folder.label}</span>
                    ) : (
                      <Button
                        variant="ghost" size="xs" className="min-w-0"
                        onClick={() => navigate(source, path.slice(0, index + 1))}
                      >
                        <span className="truncate">{folder.label}</span>
                      </Button>
                    )}
                  </span>
                ))}
              </nav>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  ref={searchInput} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                  aria-label={searchLabel} placeholder={searchLabel}
                  className="min-w-28 flex-1"
                />
                <Select items={scopeItems} value={scope} onValueChange={(value) => { if (value) setScope(value) }}>
                  <SelectTrigger aria-label={t('imageReferences.searchScope')}><SelectValue /></SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {scopeItems.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <section ref={browserPane} aria-label={labelFor(source)} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {showMediaStatus && mediaStatus === 'loading' && (
                <p role="status" className="text-xs text-muted-foreground">{t('imageReferences.mediaLoading')}</p>
              )}
              {showMediaStatus && mediaStatus === 'error' && (
                <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border p-2 text-xs">
                  {t('imageReferences.mediaError')}
                  {onRetryMedia && <Button variant="outline" size="xs" onClick={onRetryMedia}>{t('common.retry')}</Button>}
                </div>
              )}
              {showNearby ? (
                !hasNearbyChoices ? (
                  <div className="flex flex-col items-center gap-2 py-6 text-center">
                    <p className="text-xs text-muted-foreground">
                      {t(keyword ? 'imageReferences.noResults' : 'imageReferences.empty')}
                    </p>
                    {!keyword && (
                      <Button variant="outline" size="sm" onClick={() => navigate('media')}>
                        {t('imageReferences.browseMedia')} <ArrowUpRight aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ) : groups.map((group) => (
                  <section key={group.id} className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-medium">{group.title}</h3>
                      {group.source && (
                        <Button
                          variant="ghost" size="xs"
                          onClick={() => { if (group.source) navigate(group.source, group.path) }}
                        >
                          {t('imageReferences.jump')} <ArrowUpRight aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    {renderGrid(group.items)}
                  </section>
                ))
              ) : (matching.length > 0 || visibleFolders.length > 0)
                ? renderGrid(matching, visibleFolders, !!keyword)
                : (!showMediaStatus || mediaStatus === 'ready' || source !== 'media') && (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    {t(keyword ? 'imageReferences.noResults' : 'imageReferences.empty')}
                  </p>
                )}
            </section>
          </div>
        )}
        preview={preview && (
            <aside
              aria-label={t('imageReferences.previewPanel')}
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto bg-muted/20 p-3 lg:w-88 lg:flex-none lg:border-s"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-sm font-medium">{preview.title}</h3>
                <Button
                  variant="ghost" size="icon-sm" aria-label={t('common.close')}
                  ref={focusPreview}
                  onClick={() => {
                    setPreview(undefined)
                    requestAnimationFrame(() => previewTrigger.current?.focus())
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
              <div className="min-h-28 flex-1 overflow-hidden rounded-lg">
                <Thumbnail
                  src={assetUrl(preview.assetId)}
                  large
                  onUnavailable={() => markAssetBroken(preview.assetId)}
                />
              </div>
              {preview.detail && <p className="text-xs text-muted-foreground">{preview.detail}</p>}
              <p className="text-xs break-words text-muted-foreground">
                {[labelFor(preview.source), ...preview.path.map(({ label }) => label)].join(' / ')}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => jumpFromPreview(preview)}>
                  {t('imageReferences.jump')} <ArrowUpRight aria-hidden="true" />
                </Button>
                <Button
                  variant={previewSelected ? 'secondary' : 'default'}
                  size="sm"
                  disabled={preview.assetId === originalAssetId
                    || brokenAssets.has(preview.assetId)
                    || (full && !sketch && !previewSelected)}
                  onClick={() => toggleImage(preview)}
                >
                  {!previewSelected && !sketch && <Plus data-icon="inline-start" aria-hidden />}
                  {t(previewSelected ? 'imageReferences.removePreview' : sketch ? 'shotSketch.select' : 'imageReferences.addPreview')}
                </Button>
              </div>
            </aside>
        )}
        footer={<>
          {draft.length > 0 && (
            <ul className="flex gap-1.5 overflow-x-auto p-0.5">
              {draft.map((image) => (
                <li key={image.assetId} className="flex max-w-48 shrink-0 items-center gap-1.5 rounded-lg border bg-background p-1">
                  <span className="size-7 shrink-0 overflow-hidden rounded">
                    <Thumbnail src={assetUrl(image.assetId)} onUnavailable={() => markAssetBroken(image.assetId)} />
                  </span>
                  <span className="truncate text-xs">{image.title}</span>
                  <Button
                    variant="ghost" size="icon-xs" aria-label={t('imageReferences.remove', { title: image.title })}
                    onClick={() => setDraft((current) => current.filter((ref) => ref.assetId !== image.assetId))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {t('imageReferences.selected', { count: draft.length, limit })}
              {full && !sketch && <span className="ms-2">{t('imageReferences.limitReached')}</span>}
            </p>
            <div className="ms-auto flex gap-2">
              <DialogClose size="sm">{t('common.cancel')}</DialogClose>
              <Button size="sm" disabled={(sketch && draft.length !== 1) || draft.length > limit || hasBrokenSelection} onClick={() => onConfirm([...draft])}>
                {sketch ? t('shotSketch.use') : draft.length === 0
                  ? t('imageReferences.apply')
                  : t('imageReferences.confirm', { count: draft.length })}
              </Button>
            </div>
          </div>
        </>}
      />
    </Dialog>
  )
}
