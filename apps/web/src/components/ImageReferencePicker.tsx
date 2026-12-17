import { useCallback, useRef, useState } from 'react'
import {
  ArrowUpRight, CaretRight, Eye, FilmStrip, Folder, Image as ImageIcon,
  ImageBroken, Images, Package, Park, Plus, Users, VideoCamera, X,
} from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { ReferencePicker, ReferencePickerCard, ReferenceSearch } from './ReferencePicker.js'
import type {
  ReferenceFolder, ReferenceGroup, ReferenceImage, ReferenceSource,
} from '../imagegen/reference-catalog.js'

type FolderCover = { folder: ReferenceFolder; cover: ReferenceImage }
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
  mode?: 'sketch' | 'rendered'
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
  fit,
  onUnavailable,
}: {
  src: string | undefined
  fit: 'cover' | 'contain' | 'preview'
  onUnavailable?: () => void
}) {
  const { t } = useTranslation()
  const [failedSrc, setFailedSrc] = useState<string>()
  const large = fit === 'preview'
  const unavailable = !src || src === failedSrc
  return (
    <span className={cn('relative flex size-full items-center justify-center overflow-hidden', !large && 'bg-muted')}>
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
          className={cn('size-full object-cover', fit === 'contain' && 'object-contain', large && 'size-auto max-h-full max-w-full rounded-xl object-contain')}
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
  const sketch = mode === 'sketch' || mode === 'rendered'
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
  const folders = new Map<string, FolderCover>()
  for (const image of here) {
    const child = image.path[path.length]
    if (!child) continue
    const current = folders.get(child.id)
    if (!current || (current.cover.title !== child.label && image.title === child.label)) {
      folders.set(child.id, { folder: child, cover: image })
    }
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

  function renderGrid(items: readonly ReferenceImage[], childFolders: readonly FolderCover[] = [], showLocation = false) {
    const seen = new Set<string>()
    return (
      <ul className={cn(
        'grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4',
        showNearby ? 'sm:grid-cols-3' : 'sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]',
      )}>
        {childFolders.map(({ folder, cover }) => (
          <li key={`folder:${folder.id}`} className="min-w-0">
            <ReferencePickerCard
              title={folder.label}
              titleIcon={<Folder className="size-4 text-muted-foreground" weight="duotone" aria-hidden />}
              onSelect={() => navigate(source, [...path, folder])}
              thumbnail={<Thumbnail src={assetUrl(cover.assetId)} fit="cover" />}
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
            <li key={image.assetId} className="group/item relative min-w-0">
              <ReferencePickerCard
                title={image.title}
                description={original ? t('imageReferences.original') : showDetails ? image.detail : undefined}
                selected={checked}
                thumbnailClassName={cn(showNearby && 'sm:aspect-video')}
                disabled={original || broken || (full && !sketch && !checked)}
                onSelect={() => toggleImage(image)}
                thumbnail={<Thumbnail src={assetUrl(image.assetId)} fit={image.source === 'character' ? 'contain' : 'cover'} onUnavailable={() => markAssetBroken(image.assetId)} />}
              >
                {showDetails && original && <span className="px-0.5 text-xs text-muted-foreground">{t('imageReferences.original')}</span>}
                {showDetails && image.detail && (
                  <span className="line-clamp-2 w-full px-0.5 break-words text-xs font-normal text-muted-foreground">{image.detail}</span>
                )}
                {showDetails && showLocation && (
                  <span className="line-clamp-1 w-full px-0.5 text-xs font-normal text-muted-foreground">
                    {[labelFor(image.source), ...image.path.map(({ label }) => label)].join(' / ')}
                  </span>
                )}
              </ReferencePickerCard>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('imageReferences.preview', { title: image.title })}
                className="absolute end-2 top-2 border-white/15! bg-black/50! text-white! backdrop-blur-md transition-opacity hover:bg-black/70! focus-visible:opacity-100 group-has-[:focus-visible]/item:opacity-100 group-hover/item:opacity-100 pointer-fine:opacity-0 motion-reduce:transition-none"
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
        title={t(mode === 'rendered' ? 'storyboard.card.chooseRenderedImage' : sketch ? 'shotSketch.choose' : 'imageReferences.title')}
        description={sketch ? contextLabel : t('imageReferences.context', { label: contextLabel })}
        sourceLabel={t('imageReferences.sources')}
        sources={sources.map(([id, icon]) => ({ id, icon, label: labelFor(id) }))}
        source={source}
        onSourceChange={navigate}
        search={(
          <ReferenceSearch inputRef={searchInput} label={searchLabel} value={query} onChange={setQuery}
            className={cn(preview && 'hidden lg:flex')}>
            <span aria-hidden className="h-4 w-px bg-border" />
            <Select items={scopeItems} value={scope} onValueChange={(value) => { if (value) setScope(value) }}>
              <SelectTrigger size="sm" aria-label={t('imageReferences.searchScope')}
                className="max-w-1/2 gap-1 border-0 bg-transparent! text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring">
                <SelectValue className="truncate" />
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                {scopeItems.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </ReferenceSearch>
        )}
        browser={(
          <div className={cn('min-h-0 min-w-0 flex-1 flex-col', preview ? 'hidden lg:flex' : 'flex')}>
            {!showNearby && (
              <nav aria-label={t('imageReferences.location')} className="flex shrink-0 items-center gap-0.5 px-4 pt-4 text-sm text-muted-foreground sm:px-6 sm:pt-5">
                {path.length === 0 ? (
                  <span className="font-medium text-foreground" aria-current="location">{labelFor(source)}</span>
                ) : (
                  <Button variant="ghost" size="xs" className="-ms-2" onClick={() => navigate(source, [])}>{labelFor(source)}</Button>
                )}
                {path.map((folder, index) => (
                  <span key={`${index}:${folder.id}`} className="inline-flex min-w-0 items-center gap-0.5">
                    <CaretRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                    {index === path.length - 1 ? (
                      <span aria-current="location" className="min-w-0 truncate px-2 text-xs font-medium text-foreground">{folder.label}</span>
                    ) : (
                      <Button
                        variant="ghost" size="xs" className="min-w-0 shrink"
                        onClick={() => navigate(source, path.slice(0, index + 1))}
                      >
                        <span className="truncate">{folder.label}</span>
                      </Button>
                    )}
                  </span>
                ))}
              </nav>
            )}
            <section ref={browserPane} aria-label={labelFor(source)} className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pt-3 pb-6 sm:px-6 sm:pt-4">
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
                  <div className="flex min-h-full flex-col items-center justify-center gap-3 pb-6 text-center">
                    <Images className="size-9 text-muted-foreground/60" aria-hidden />
                    <p className="text-sm text-muted-foreground">
                      {t(keyword ? 'imageReferences.noResults' : 'imageReferences.empty')}
                    </p>
                    {!keyword && (
                      <Button variant="secondary" className="px-4" onClick={() => navigate('media')}>
                        {t('imageReferences.browseMedia')} <ArrowUpRight aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ) : groups.map((group) => (
                  <section key={group.id} className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[13px] font-medium text-muted-foreground">{group.title}</h3>
                      {group.source && (
                        <Button
                          variant="ghost" size="xs" className="text-muted-foreground"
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
                  <p className="grid min-h-full place-items-center pb-6 text-center text-sm text-muted-foreground">
                    {t(keyword ? 'imageReferences.noResults' : 'imageReferences.empty')}
                  </p>
                )}
            </section>
          </div>
        )}
        preview={preview && (
            <aside
              aria-label={t('imageReferences.previewPanel')}
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain bg-fill-subtle p-4 lg:w-80 lg:flex-none xl:w-88"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-sm font-medium">{preview.title}</h3>
                <Button
                  variant="ghost" size="icon-sm" className="focus-visible:ring-1" aria-label={t('common.close')}
                  ref={focusPreview}
                  onClick={() => {
                    setPreview(undefined)
                    requestAnimationFrame(() => previewTrigger.current?.focus())
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
              <div className="min-h-28 flex-1 overflow-hidden rounded-xl">
                <Thumbnail
                  src={assetUrl(preview.assetId)}
                  fit="preview"
                  onUnavailable={() => markAssetBroken(preview.assetId)}
                />
              </div>
              {preview.detail && <p className="text-xs break-words text-muted-foreground">{preview.detail}</p>}
              <p className="text-xs break-words text-muted-foreground">
                {[labelFor(preview.source), ...preview.path.map(({ label }) => label)].join(' / ')}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => jumpFromPreview(preview)}>
                  {t('imageReferences.jump')} <ArrowUpRight aria-hidden="true" />
                </Button>
                <Button
                  variant={previewSelected ? 'secondary' : 'default'} className="ms-auto px-3"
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
        footer={(
          <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 sm:flex-nowrap">
            <p aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
              {t('imageReferences.selected', { count: draft.length, limit })}
              {full && !sketch && <span className="block">{t('imageReferences.limitReached')}</span>}
            </p>
            {draft.length > 0 && (
              <ul className="order-first flex w-full gap-2 overflow-x-auto overscroll-contain px-1.5 py-1.5 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
                {draft.map((image) => (
                  <li key={image.assetId} className="group/ref relative size-9 shrink-0" title={image.title}>
                    <span className="block size-full overflow-hidden rounded-lg ring-1 ring-border/50">
                      <Thumbnail src={assetUrl(image.assetId)} fit={image.source === 'character' ? 'contain' : 'cover'} onUnavailable={() => markAssetBroken(image.assetId)} />
                    </span>
                    <Button
                      variant="ghost" size="icon-xs" aria-label={t('imageReferences.remove', { title: image.title })}
                      className="absolute -end-1 -top-1 size-5 bg-primary! text-primary-foreground! shadow-sm ring-1 ring-card transition-opacity group-hover/ref:opacity-100 focus-visible:opacity-100 pointer-fine:opacity-0 motion-reduce:transition-none"
                      onClick={() => setDraft((current) => current.filter((ref) => ref.assetId !== image.assetId))}
                    >
                      <X weight="bold" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="ms-auto flex gap-2">
              <DialogClose variant="ghost" className="px-4 text-muted-foreground">{t('common.cancel')}</DialogClose>
              <Button className="px-5" disabled={(sketch && draft.length !== 1) || draft.length > limit || hasBrokenSelection} onClick={() => onConfirm([...draft])}>
                {mode === 'rendered' ? t('common.confirm') : sketch ? t('shotSketch.use') : draft.length === 0
                  ? t('imageReferences.apply')
                  : t('imageReferences.confirm', { count: draft.length })}
              </Button>
            </div>
          </div>
        )}
      />
    </Dialog>
  )
}
