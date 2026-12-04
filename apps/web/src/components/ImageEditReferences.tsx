import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ImageSquare, X } from '@phosphor-icons/react'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import { listEntityImageVersions } from '../imagegen/api.js'
import {
  buildReferenceCatalog, type ImageReferenceTarget, type ReferenceSelection,
} from '../imagegen/reference-catalog.js'
import { loadRecentImageEditReferences } from '../imagegen/recent-edit-references.js'
import { loadMediaLibrary, resolveMediaAssetUrl } from '../media-library/api.js'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import { ImageReferencePicker } from './ImageReferencePicker.js'

export function ImageAssetPicker({ runtime, target, references, limit, contextLabel, mode, confirming, onConfirm, onClose }: {
  runtime: AppRuntime
  target: ImageReferenceTarget
  references: readonly ReferenceSelection[]
  limit: number
  contextLabel?: string
  mode?: 'sketch'
  confirming?: boolean
  onConfirm(items: ReferenceSelection[]): void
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
    ...(media ? { media } : {}), recent, characterHistory,
  }), [runtime, target, t, media, recent, characterHistory, revision])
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

  return (
    <ImageReferencePicker
      contextLabel={contextLabel ?? [runtime.dramaName, catalog.contextLabel].filter(Boolean).join(' · ')}
      originalAssetId={target.assetId}
      images={catalog.images}
      nearby={catalog.nearby}
      defaultPaths={catalog.defaultPaths}
      assetUrl={target.kind === 'library' ? (ref) => resolveMediaAssetUrl(ref, localAssetUrl) : localAssetUrl}
      references={references}
      limit={limit}
      {...(mode ? { mode } : {})}
      {...(confirming ? { confirming } : {})}
      mediaStatus={mediaStatus}
      onRetryMedia={() => { setMediaStatus('loading'); setMediaRevision((value) => value + 1) }}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}

function ReferenceThumbnail({ reference, assetUrl, remove, disabled }: {
  reference: ReferenceSelection
  assetUrl(assetId: string): string
  remove(): void
  disabled: boolean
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
      {src && <img src={src} alt={name} className="size-full rounded-lg object-cover" />}
      <IconTooltipButton
        label={t('production.nodes.removeReference', { name })}
        disabled={disabled}
        className="absolute right-0 top-0 size-5 rounded-full bg-background/85 hover:bg-background [&_svg:not([class*='size-'])]:size-3"
        onClick={remove}
      >
        <X />
      </IconTooltipButton>
    </div>
  )
}

const emptyReferences: readonly ReferenceSelection[] = []

export function useImageEditReferences(target: ImageReferenceTarget | null, maxReferences: number, disabled: boolean) {
  const runtime = useContext(AppRuntimeContext)
  const { t } = useTranslation()
  const scope = target ? `${runtime?.dramaId ?? ''}/${target.assetId}` : ''
  const [draft, setDraft] = useState<{ scope: string; items: readonly ReferenceSelection[] }>()
  const [openScope, setOpenScope] = useState<string>()
  const uploaded = useRef(new WeakMap<File, string>())
  const limit = Math.max(0, maxReferences - 1)
  const references = draft?.scope === scope ? draft.items : emptyReferences
  const isOpen = !!scope && openScope === scope

  useEffect(() => {
    if (!scope) {
      setDraft(undefined)
      setOpenScope(undefined)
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

  if (!target || !runtime || (limit === 0 && !references.length)) {
    return { prepare, isOpen, hasReferences: false, action: null, attachments: null }
  }
  const close = () => setOpenScope(undefined)
  const assetUrl = (id: string) => runtime.assetStore.url(id)
  return {
    prepare,
    isOpen,
    hasReferences: references.length > 0,
    action: (
      <>
        <IconTooltipButton
          label={t('production.nodes.addReference')}
          className="rounded-full"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={() => setOpenScope(scope)}
        >
          <ImageSquare />
        </IconTooltipButton>
        {isOpen && (
          <ImageAssetPicker
            runtime={runtime} target={target} limit={limit} references={references}
            onClose={close}
            onConfirm={(items) => { setDraft({ scope, items }); close() }}
          />
        )}
      </>
    ),
    attachments: references.length > 0 && (
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto px-2 py-1" role="group" aria-label={t('production.nodes.referenceImages')}>
        {references.map((reference, index) => (
          <ReferenceThumbnail
            key={reference.kind === 'asset'
              ? reference.image.assetId
              : JSON.stringify([reference.file.name, reference.file.type, reference.file.lastModified, reference.file.size])}
            reference={reference} assetUrl={assetUrl} disabled={disabled}
            remove={() => setDraft({ scope, items: references.filter((_, itemIndex) => itemIndex !== index) })}
          />
        ))}
      </div>
    ),
  }
}
