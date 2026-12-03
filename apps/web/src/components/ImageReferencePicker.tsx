import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, CaretRight, Check, Eye, FilmStrip, Folder, Image as ImageIcon,
  ImageBroken, Images, Park, UploadSimple, Users, VideoCamera, X,
} from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import type {
  ReferenceFolder, ReferenceGroup, ReferenceImage, ReferenceSelection, ReferenceSource,
} from '../imagegen/reference-catalog.js'

type FolderPath = readonly ReferenceFolder[]
type Source = ReferenceSource | 'nearby' | 'upload'
type SearchScope = 'location' | 'source' | 'drama'

type ImageReferencePickerProps = {
  contextLabel: string
  originalAssetId: string
  images: readonly ReferenceImage[]
  nearby: readonly ReferenceGroup[]
  defaultPaths?: Partial<Record<ReferenceSource, FolderPath>>
  assetUrl: (assetId: string) => string
  references: readonly ReferenceSelection[]
  limit: number
  mode?: 'sketch'
  confirming?: boolean
  mediaStatus?: 'loading' | 'error' | 'ready'
  onRetryMedia?: () => void
  onConfirm: (refs: ReferenceSelection[]) => void
  onClose: () => void
}

const sources = [
  ['nearby', Images], ['storyboard', FilmStrip], ['character', Users], ['setting', Park],
  ['production', VideoCamera], ['media', ImageIcon], ['upload', UploadSimple],
] as const
const scopes = ['location', 'source', 'drama'] as const
const imageFormats = ['image/png', 'image/jpeg', 'image/webp']

function underPath(path: FolderPath, parent: FolderPath) {
  return parent.every((folder, index) => folder.id === path[index]?.id)
}

function fileKey(file: File) {
  return JSON.stringify([file.name, file.type, file.size, file.lastModified])
}

function selectionKey(selection: ReferenceSelection) {
  return selection.kind === 'asset' ? `asset:${selection.image.assetId}` : `file:${fileKey(selection.file)}`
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

function FileThumbnail({ file, onUnavailable }: { file: File; onUnavailable?: () => void }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <Thumbnail src={src} {...(onUnavailable ? { onUnavailable } : {})} />
}

export function ImageReferencePicker({
  contextLabel, originalAssetId, images, nearby, defaultPaths, assetUrl, references, limit,
  mode, confirming = false, mediaStatus = 'ready', onRetryMedia, onConfirm, onClose,
}: ImageReferencePickerProps) {
  const { t } = useTranslation()
  const sketch = mode === 'sketch'
  const searchLabel = t(sketch ? 'shotSketch.search' : 'imageReferences.search')
  const [source, setSource] = useState<Source>('nearby')
  const [paths, setPaths] = useState<Partial<Record<ReferenceSource, FolderPath>>>({})
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SearchScope>('drama')
  const [preview, setPreview] = useState<ReferenceImage>()
  const [unsupportedFile, setUnsupportedFile] = useState(false)
  const [brokenAssets, setBrokenAssets] = useState<ReadonlySet<string>>(() => new Set())
  const [brokenFiles, setBrokenFiles] = useState<ReadonlySet<string>>(() => new Set())
  const [draft, setDraft] = useState(() => {
    const valid = references.filter((item) => item.kind === 'file' || item.image.assetId !== originalAssetId)
    return [...new Map(valid.map((item) => [selectionKey(item), item])).values()]
  })
  const uploadInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const browserPane = useRef<HTMLElement>(null)
  const previewTrigger = useRef<HTMLButtonElement>(null)
  const focusPreview = useCallback((button: HTMLButtonElement | null) => {
    button?.focus({ preventScroll: true })
  }, [])

  const labelFor = (id: Source) => t(`imageReferences.source.${id}`)
  const fileLabel = t('imageReferences.uploadChoose')
  const selected = new Set(draft.map(selectionKey))
  const previewSelected = preview !== undefined && selected.has(`asset:${preview.assetId}`)
  const full = draft.length >= limit
  const hasBrokenSelection = draft.some((item) =>
    item.kind === 'asset' ? brokenAssets.has(item.image.assetId) : brokenFiles.has(fileKey(item.file)))
  const keyword = query.trim().toLocaleLowerCase()
  const catalogSource = source === 'nearby' || source === 'upload' ? undefined : source
  const path = catalogSource ? paths[catalogSource] ?? defaultPaths?.[catalogSource] ?? [] : []
  const here = images.filter((image) => image.source === catalogSource && underPath(image.path, path))
  const folders = new Map<string, ReferenceFolder>()
  for (const image of here) {
    const child = image.path[path.length]
    if (child && !folders.has(child.id)) folders.set(child.id, child)
  }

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
  const showMediaStatus = source === 'media' || (!!keyword && scope === 'drama' && source !== 'upload')
  const scopeItems = scopes.map((value) => ({ value, label: t(`imageReferences.scope.${value}`) }))

  function navigate(nextSource: Source, nextPath?: FolderPath) {
    setSource(nextSource)
    if (nextSource !== 'nearby' && nextSource !== 'upload' && nextPath) {
      setPaths((current) => ({ ...current, [nextSource]: nextPath }))
    }
    setQuery('')
    setScope(nextSource === 'nearby' ? 'drama' : 'location')
    setPreview(undefined)
    if (browserPane.current) browserPane.current.scrollTop = 0
  }

  function jumpFromPreview(image: ReferenceImage) {
    navigate(image.source, image.path)
    requestAnimationFrame(() => searchInput.current?.focus())
  }

  function toggleImage(image: ReferenceImage) {
    if (image.assetId === originalAssetId) return
    const item: ReferenceSelection = { kind: 'asset', image }
    const key = selectionKey(item)
    setDraft((current) => {
      if (current.some((ref) => selectionKey(ref) === key)) {
        return current.filter((ref) => selectionKey(ref) !== key)
      }
      if (sketch) return [item]
      return current.length < limit ? [...current, item] : current
    })
  }

  function markAssetBroken(assetId: string) {
    setBrokenAssets((current) => current.has(assetId) ? current : new Set([...current, assetId]))
  }

  function markFileBroken(file: File) {
    const key = fileKey(file)
    setBrokenFiles((current) => current.has(key) ? current : new Set([...current, key]))
  }

  function addFiles(files: FileList | null) {
    const input = Array.from(files ?? [])
    const supported = input.filter((file) => imageFormats.includes(file.type))
    setUnsupportedFile(supported.length < input.length)
    if (sketch) {
      if (supported[0]) setDraft([{ kind: 'file', file: supported[0] }])
      return
    }
    setDraft((current) => {
      const keys = new Set(current.map(selectionKey))
      const next = [...current]
      for (const file of supported) {
        if (next.length >= limit) break
        const item: ReferenceSelection = { kind: 'file', file }
        const key = selectionKey(item)
        if (keys.has(key)) continue
        keys.add(key)
        next.push(item)
      }
      return next
    })
  }

  function renderImages(items: readonly ReferenceImage[], showLocation = false) {
    const seen = new Set<string>()
    return (
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]">
        {items.map((image) => {
          if (seen.has(image.assetId)) return null
          seen.add(image.assetId)
          const original = image.assetId === originalAssetId
          const checked = selected.has(`asset:${image.assetId}`)
          const broken = brokenAssets.has(image.assetId)
          return (
            <li key={image.assetId} className="relative min-w-0">
              <Button
                variant="ghost"
                aria-label={image.title}
                aria-description={original ? t('imageReferences.original') : image.detail}
                aria-pressed={checked}
                disabled={original || broken || (full && !sketch && !checked)}
                onClick={() => toggleImage(image)}
                className={cn(
                  'flex h-full w-full flex-col items-start justify-start gap-1 rounded-lg border border-border/70 bg-background p-1.5 text-left whitespace-normal',
                  checked && 'border-primary ring-1 ring-primary',
                )}
              >
                <span className="relative aspect-[4/3] w-full overflow-hidden rounded-md">
                  <Thumbnail src={assetUrl(image.assetId)} onUnavailable={() => markAssetBroken(image.assetId)} />
                  {checked && (
                    <span className="absolute start-1 top-1 rounded-full bg-primary p-1 text-primary-foreground">
                      <Check className="size-3" aria-hidden="true" />
                    </span>
                  )}
                </span>
                <span className="line-clamp-2 w-full text-xs font-medium">{image.title}</span>
                {original && <span className="text-[11px] text-muted-foreground">{t('imageReferences.original')}</span>}
                {image.detail && (
                  <span className="line-clamp-2 text-[11px] font-normal text-muted-foreground">{image.detail}</span>
                )}
                {showLocation && (
                  <span className="line-clamp-1 text-[11px] font-normal text-muted-foreground">
                    {[labelFor(image.source), ...image.path.map(({ label }) => label)].join(' / ')}
                  </span>
                )}
              </Button>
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
    <Dialog open onOpenChange={(open) => { if (!open && !confirming) onClose() }}>
      <DialogContent
        data-dl-reference-picker=""
        className="flex h-[min(88dvh,48rem)] w-[min(96vw,72rem)] max-w-none flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="border-b px-4 py-3 sm:px-5">
          <DialogTitle>{t(sketch ? 'shotSketch.choose' : 'imageReferences.title')}</DialogTitle>
          <DialogDescription className="truncate">
            {sketch ? contextLabel : t('imageReferences.context', { label: contextLabel })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav
            aria-label={t('imageReferences.sources')}
            className="flex shrink-0 gap-1 overflow-x-auto border-b bg-muted/25 p-2 sm:w-40 sm:flex-col sm:overflow-y-auto sm:border-e sm:border-b-0"
          >
            {sources.map(([id, Icon]) => (
              <Button
                key={id}
                variant="ghost"
                size="sm"
                aria-current={source === id ? 'page' : undefined}
                onClick={() => navigate(id)}
                className={cn('justify-start', source === id && 'bg-muted font-semibold')}
              >
                <Icon aria-hidden="true" />
                {labelFor(id)}
              </Button>
            ))}
          </nav>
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
              {source !== 'upload' && (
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
              )}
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
              {source === 'upload' ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed bg-muted/25 p-5 text-center">
                  <UploadSimple className="size-6 text-muted-foreground" aria-hidden="true" />
                  <p className="text-xs text-muted-foreground">{t(sketch ? 'shotSketch.uploadHelp' : 'imageReferences.uploadHelp')}</p>
                  <Button variant="outline" size="sm" disabled={full && !sketch} onClick={() => uploadInput.current?.click()}>
                    {fileLabel}
                  </Button>
                  <input
                    ref={uploadInput} type="file" accept={imageFormats.join(',')} multiple={!sketch} hidden aria-label={fileLabel}
                    disabled={full && !sketch}
                    onChange={(event) => {
                      addFiles(event.currentTarget.files)
                      event.currentTarget.value = ''
                    }}
                  />
                  {unsupportedFile && <p role="status" className="text-xs text-destructive">{t('imageReferences.uploadUnsupported')}</p>}
                </div>
              ) : showNearby ? (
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
                    {renderImages(group.items)}
                  </section>
                ))
              ) : (
                <>
                  {!keyword && folders.size > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {[...folders.values()].map((folder) => (
                        <Button key={folder.id} variant="outline" size="sm" onClick={() => navigate(source, [...path, folder])}>
                          <Folder aria-hidden="true" />{folder.label}
                        </Button>
                      ))}
                    </div>
                  )}
                  {matching.length > 0 ? renderImages(matching, !!keyword) : (
                    (keyword || folders.size === 0) && (!showMediaStatus || mediaStatus === 'ready' || source !== 'media') && (
                      <p className="py-6 text-center text-xs text-muted-foreground">
                        {t(keyword ? 'imageReferences.noResults' : 'imageReferences.empty')}
                      </p>
                    )
                  )}
                </>
              )}
            </section>
          </div>
          {preview && (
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
                  {t(previewSelected ? 'imageReferences.removePreview' : sketch ? 'shotSketch.select' : 'imageReferences.addPreview')}
                </Button>
              </div>
            </aside>
          )}
        </div>
        <footer className="space-y-2 border-t bg-muted/25 px-3 py-2.5 sm:px-4">
          {draft.length > 0 && (
            <ul className="flex gap-1.5 overflow-x-auto p-0.5">
              {draft.map((item) => {
                const title = item.kind === 'asset' ? item.image.title : item.file.name
                const key = selectionKey(item)
                return (
                  <li key={key} className="flex max-w-48 shrink-0 items-center gap-1.5 rounded-lg border bg-background p-1">
                    <span className="size-7 shrink-0 overflow-hidden rounded">
                      {item.kind === 'asset' ? (
                        <Thumbnail
                          src={assetUrl(item.image.assetId)}
                          onUnavailable={() => markAssetBroken(item.image.assetId)}
                        />
                      ) : (
                        <FileThumbnail
                          file={item.file}
                          onUnavailable={() => markFileBroken(item.file)}
                        />
                      )}
                    </span>
                    <span className="truncate text-xs">{title}</span>
                    <Button
                      variant="ghost" size="icon-xs" aria-label={t('imageReferences.remove', { title })}
                      onClick={() => setDraft((current) => current.filter((ref) => selectionKey(ref) !== key))}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {t('imageReferences.selected', { count: draft.length, limit })}
              {full && !sketch && <span className="ms-2">{t('imageReferences.limitReached')}</span>}
            </p>
            <div className="ms-auto flex gap-2">
              <DialogClose size="sm" disabled={confirming}>{t('common.cancel')}</DialogClose>
              <Button size="sm" disabled={confirming || (sketch && draft.length !== 1) || draft.length > limit || hasBrokenSelection} onClick={() => onConfirm([...draft])}>
                {sketch ? t(confirming ? 'common.loading' : 'shotSketch.use') : draft.length === 0
                  ? t('imageReferences.apply')
                  : t('imageReferences.confirm', { count: draft.length })}
              </Button>
            </div>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
