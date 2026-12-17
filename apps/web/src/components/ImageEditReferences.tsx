import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { LockSimple, Plus, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import { listEntityImageVersions, type CharacterLookReferenceResult } from '../imagegen/api.js'
import {
  buildReferenceCatalog, type ImageReferenceTarget, type ReferenceImage,
} from '../imagegen/reference-catalog.js'
import { loadRecentImageEditReferences } from '../imagegen/recent-edit-references.js'
import { emptyCharacterLookReferences, useCharacterLookReferences } from '../imagegen/useCharacterLookReferences.js'
import { loadMediaLibrary, resolveMediaAssetUrl } from '../media-library/api.js'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import { ImageReferencePicker } from './ImageReferencePicker.js'
import { ImageSourceMenu } from './ImageSourceMenu.js'

export function ImageAssetPicker({ runtime, target, references, limit, contextLabel, mode, excludedAssetIds, characterLookReferences, onConfirm, onClose }: {
  runtime: AppRuntime
  target: ImageReferenceTarget
  references: readonly ReferenceImage[]
  limit: number
  contextLabel?: string
  mode?: 'sketch' | 'rendered'
  excludedAssetIds?: readonly string[]
  characterLookReferences?: CharacterLookReferenceResult
  onConfirm(items: ReferenceImage[]): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const [media, setMedia] = useState<Awaited<ReturnType<typeof loadMediaLibrary>>>()
  const [mediaStatus, setMediaStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [mediaRevision, setMediaRevision] = useState(0)
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof loadRecentImageEditReferences>>>([])
  const [characterHistory, setCharacterHistory] = useState<Awaited<ReturnType<typeof listEntityImageVersions>>>([])
  const [revision, setRevision] = useState(0)
  const { assetStore, imageGen, session, entityStore } = runtime
  const localAssetUrl = (assetId: string) => assetStore.url(assetId)
  const { data: lookReferences } = useCharacterLookReferences(
    imageGen,
    entityStore,
    characterLookReferences ? entityStore.getCharacters() : [],
    characterLookReferences ?? emptyCharacterLookReferences,
  )

  useEffect(() => {
    const update = () => setRevision((value) => value + 1)
    const stopSession = session.subscribe(update)
    const stopEntities = entityStore.subscribe(update)
    return () => { stopSession(); stopEntities() }
  }, [session, entityStore])

  useEffect(() => {
    const controller = new AbortController()
    void loadMediaLibrary(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setMedia(result)
      setMediaStatus('ready')
    }).catch(() => { if (!controller.signal.aborted) setMediaStatus('error') })
    return () => controller.abort()
  }, [mediaRevision, runtime.dramaId])

  const catalog = useMemo(() => buildReferenceCatalog(runtime, target, t, {
    ...(media ? { media } : {}), recent, characterHistory, characterLookReferences: lookReferences.references,
  }), [runtime, target, t, media, recent, characterHistory, lookReferences, revision])
  const hasNearby = catalog.nearby.some(({ id }) => id !== 'recent')

  useEffect(() => {
    if (!imageGen || hasNearby) return
    const controller = new AbortController()
    void loadRecentImageEditReferences(imageGen, controller.signal).then((result) => {
      if (!controller.signal.aborted) setRecent(result)
    }).catch(() => {})
    return () => controller.abort()
  }, [imageGen, hasNearby])

  useEffect(() => {
    if (!imageGen) return
    const controller = new AbortController()
    const request: typeof fetch = (input, init) => (imageGen.fetchFn ?? fetch)(input, { ...init, signal: controller.signal })
    void listEntityImageVersions(imageGen.baseUrl, imageGen.dramaId, 'character', request).then((rows) => {
      if (!controller.signal.aborted && Array.isArray(rows)) setCharacterHistory(rows)
    }).catch(() => {})
    return () => controller.abort()
  }, [imageGen])

  const excluded = new Set([...(excludedAssetIds ?? []), ...lookReferences.unavailableAssetIds])
  return (
    <ImageReferencePicker
      contextLabel={contextLabel ?? [runtime.dramaName, catalog.contextLabel].filter(Boolean).join(' · ')}
      originalAssetId={target.assetId}
      images={excluded.size > 0 ? catalog.images.filter(({ assetId }) => !excluded.has(assetId)) : catalog.images}
      nearby={excluded.size > 0 ? catalog.nearby.map((group) => ({
        ...group, items: group.items.filter(({ assetId }) => !excluded.has(assetId)),
      })).filter(({ items }) => items.length > 0) : catalog.nearby}
      defaultPaths={catalog.defaultPaths}
      assetUrl={target.kind === 'library' ? (ref) => resolveMediaAssetUrl(ref, localAssetUrl) : localAssetUrl}
      references={references}
      limit={limit}
      {...(mode ? { mode } : {})}
      mediaStatus={mediaStatus}
      onRetryMedia={() => { setMediaStatus('loading'); setMediaRevision((value) => value + 1) }}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}

export type ReferenceSelection = { kind: 'asset'; image: ReferenceImage } | { kind: 'file'; file: File }

function fileKey(file: File) {
  return JSON.stringify([file.name, file.type, file.size, file.lastModified])
}

function ReferenceThumbnail({ reference, assetUrl, remove, disabled, onPreview, position, active }: {
  reference: ReferenceSelection
  assetUrl(assetId: string): string
  remove?: () => void
  disabled: boolean
  onPreview?: () => void
  position?: number
  active?: boolean
}) {
  const { t } = useTranslation()
  const [fileUrl, setFileUrl] = useState<string>()
  const file = reference.kind === 'file' ? reference.file : undefined
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const image = reference.kind === 'asset' ? reference.image : undefined
  const name = image ? [image.title, image.detail].filter(Boolean).join(' · ') : file?.name
  const src = image ? assetUrl(image.assetId) : fileUrl
  return (
    <div className="relative size-10 shrink-0 rounded-lg bg-muted" title={name}>
      {onPreview ? (
        <button
          type="button" disabled={disabled} aria-pressed={active}
          className="size-full rounded-lg aria-pressed:outline-2 aria-pressed:outline-offset-1 aria-pressed:outline-foreground"
          onClick={onPreview}
        >
          {src && <img src={src} alt={name} className="size-full rounded-lg object-cover" />}
        </button>
      ) : src && <img src={src} alt={name} className="size-full rounded-lg object-cover" />}
      {position !== undefined && (
        <span aria-hidden className="pointer-events-none absolute bottom-0 left-0 rounded-tr-md bg-black/70 px-1 text-[10px] text-white">
          {position}
        </span>
      )}
      {position !== undefined && !remove && (
        <LockSimple aria-hidden className="pointer-events-none absolute right-0.5 top-0.5 size-3.5 rounded bg-black/70 p-px text-white" />
      )}
      {remove && <IconTooltipButton
        label={t('production.nodes.removeReference', { name })}
        disabled={disabled}
        className="absolute right-0 top-0 size-5 rounded-full bg-background/85 hover:bg-background [&_svg:not([class*='size-'])]:size-3"
        onClick={remove}
      >
        <X />
      </IconTooltipButton>}
    </div>
  )
}

const emptyReferences: readonly ReferenceSelection[] = []

export function useImageEditReferences(target: ImageReferenceTarget | null, maxReferences: number, disabled: boolean) {
  return useImageReferences(target, maxReferences, disabled)
}

export function useImageReferences(
  target: ImageReferenceTarget | null,
  maxReferences: number,
  disabled: boolean,
  generation?: {
    initial: readonly ReferenceImage[]
    locked: readonly ReferenceImage[]
    onPreview(reference: ReferenceSelection): void
    onOrderChange(): void
    active?(reference: ReferenceSelection): boolean
    contextLabel: string
    characterLookReferences?: CharacterLookReferenceResult
  },
) {
  const runtime = useContext(AppRuntimeContext)
  const { t } = useTranslation()
  const scope = target ? `${runtime?.dramaId ?? ''}/${target.assetId}` : ''
  const [draft, setDraft] = useState<{ scope: string; items: readonly ReferenceSelection[] }>()
  const [openScope, setOpenScope] = useState<string>()
  const [menuScope, setMenuScope] = useState<string>()
  const uploaded = useRef(new WeakMap<File, string>())
  const limit = Math.max(0, maxReferences - (generation?.locked.length ?? 1))
  const initial = generation?.initial.map((image): ReferenceSelection => ({ kind: 'asset', image })) ?? emptyReferences
  const references = draft?.scope === scope ? draft.items : initial
  const locked = generation?.locked.map((image): ReferenceSelection => ({ kind: 'asset', image })) ?? emptyReferences
  const pickerOpen = !!scope && openScope === scope
  const isOpen = pickerOpen || (!!scope && menuScope === scope)

  useEffect(() => {
    if (!scope) {
      setDraft(undefined)
      setOpenScope(undefined)
      setMenuScope(undefined)
      uploaded.current = new WeakMap()
    }
  }, [scope])

  const prepare = async () => {
    if (references.length > limit) throw new UiError('production.nodes.referenceLimit', { count: limit })
    if (!runtime) return []
    const ids: string[] = []
    for (const reference of references) {
      if (reference.kind === 'asset') {
        ids.push(reference.image.assetId)
        continue
      }
      const { file } = reference
      let id = uploaded.current.get(file)
      if (!id) {
        id = (await runtime.assetStore.upload(file, 'production_image')).assetId
        uploaded.current.set(file, id)
      }
      ids.push(id)
    }
    return Array.from(new Set(ids)).filter((assetId) => assetId !== target?.assetId)
  }

  const close = () => setOpenScope(undefined)
  const assetUrl = (id: string) => runtime?.assetStore.url(id) ?? ''
  const label = t('production.nodes.addReference')
  const fileCount = references.filter((item) => item.kind === 'file').length
  const ordered = [...locked, ...references]
  const openPicker = () => setOpenScope(scope)
  return {
    prepare,
    isOpen,
    overLimit: references.length > limit || (generation !== undefined && locked.length > maxReferences),
    hasReferences: references.length > 0,
    items: ordered,
    changed: generation !== undefined && draft?.scope === scope,
    openPicker,
    move(from: number, direction: -1 | 1) {
      const index = from - locked.length
      const nextIndex = index + direction
      if (index < 0 || nextIndex < 0 || nextIndex >= references.length) return
      const items = [...references]
      const [item] = items.splice(index, 1)
      if (!item) return
      items.splice(nextIndex, 0, item)
      setDraft({ scope, items })
      generation?.onOrderChange()
    },
    action: runtime && target && (limit > 0 || references.length > 0) && (
      <>
        <ImageSourceMenu
          trigger={(
            <Button type="button" variant="ghost" size="icon-xs" aria-label={label} className="rounded-full">
              <Plus aria-hidden />
            </Button>
          )}
          tooltip={label}
          side="top"
          disabled={disabled}
          uploadDisabled={references.length >= limit}
          multiple
          onOpenChange={(open) => setMenuScope(open ? scope : undefined)}
          onSelectResources={openPicker}
          onSelectFiles={(files) => {
            const existing = new Set(references.flatMap((item) => item.kind === 'file' ? [fileKey(item.file)] : []))
            const uniqueFiles = [...new Map(files.map((file) => [fileKey(file), file])).entries()]
              .filter(([key]) => !existing.has(key))
            if (generation && uniqueFiles.length > limit - references.length) {
              toast.error(t('production.nodes.referenceLimit', { count: maxReferences }))
            }
            setDraft((current) => {
              const items = current?.scope === scope ? [...current.items] : [...initial]
              const keys = new Set(items.flatMap((item) => item.kind === 'file' ? [fileKey(item.file)] : []))
              for (const [key, file] of uniqueFiles) {
                if (items.length >= limit) break
                if (keys.has(key)) continue
                keys.add(key)
                items.push({ kind: 'file', file })
              }
              return { scope, items }
            })
          }}
        />
        {pickerOpen && (
          <ImageAssetPicker
            runtime={runtime}
            target={target}
            limit={Math.max(0, limit - fileCount)}
            references={references.flatMap((item) => item.kind === 'asset' ? [item.image] : [])}
            {...(generation ? { excludedAssetIds: generation.locked.map(({ assetId }) => assetId) } : {})}
            {...(generation ? { contextLabel: generation.contextLabel } : {})}
            {...(generation?.characterLookReferences ? { characterLookReferences: generation.characterLookReferences } : {})}
            onClose={close}
            onConfirm={(images) => {
              const selected = new Map(images.map((image) => [image.assetId, image]))
              const items = references.flatMap<ReferenceSelection>((item) => {
                if (item.kind === 'file') return [item]
                const image = selected.get(item.image.assetId)
                selected.delete(item.image.assetId)
                return image ? [{ kind: 'asset', image }] : []
              })
              for (const image of selected.values()) items.push({ kind: 'asset', image })
              if (references.some((item, index) => {
                const next = items[index]
                if (item.kind === 'file') return next?.kind !== 'file' || next.file !== item.file
                return next?.kind !== 'asset' || next.image.assetId !== item.image.assetId
              })) generation?.onOrderChange()
              setDraft({ scope, items })
              close()
            }}
          />
        )}
      </>
    ),
    attachments: ordered.length > 0 && (
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto px-2 py-1" role="group" aria-label={t('production.nodes.referenceImages')}>
        {ordered.map((reference, index) => (
          <ReferenceThumbnail
            key={reference.kind === 'asset'
              ? reference.image.assetId
              : fileKey(reference.file)}
            reference={reference} assetUrl={assetUrl} disabled={disabled}
            {...(index >= locked.length ? {
              remove: () => {
                setDraft({ scope, items: references.filter((_, itemIndex) => itemIndex !== index - locked.length) })
                generation?.onOrderChange()
              },
            } : {})}
            {...(generation ? {
              position: index + 1, onPreview: () => generation.onPreview(reference),
              active: generation.active?.(reference) ?? false,
            } : {})}
          />
        ))}
      </div>
    ),
  }
}
