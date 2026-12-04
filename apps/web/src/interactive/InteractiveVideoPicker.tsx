import { useEffect, useMemo, useState } from 'react'
import { Image as ImageIcon, VideoCamera } from '@phosphor-icons/react'
import type { AssetStore, DramaSession, SceneId } from '@dreamloom/script-core'
import { ReferencePicker, ReferencePickerCard } from '@/components/ReferencePicker'
import { VideoThumbnail } from '@/components/VideoThumbnail'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { listRollVideoPreviews, type RollVideoPreview } from '../videogen/api.js'
import type { VideoGenClientConfig } from '../videogen/useVideoGenJobs.js'
import { useInteractiveVideoLabels } from './interactive-video-labels.js'
import {
  loadLibraryVideoOptions, projectVideoOptions, type InteractiveVideoOption, type SelectedInteractiveVideo,
} from './interactive-video-catalog.js'
import { interactiveVideoAssetRef, interactiveVideoUrl } from './interactive-video-source.js'

type LibraryState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; options: InteractiveVideoOption[] }
type ProductionState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; previews: RollVideoPreview[] }

const emptyPreviews: readonly RollVideoPreview[] = []

type InteractiveVideoPickerProps = {
  dramaId: string
  sceneId: SceneId
  session: DramaSession
  assetStore: Pick<AssetStore, 'url'>
  videoGen: VideoGenClientConfig | undefined
  selectedVideo: SelectedInteractiveVideo | undefined
  onSelect: (selection: SelectedInteractiveVideo) => void
}

function InteractiveVideoPreview({ src, className }: { src: string; className?: string }) {
  const labels = useInteractiveVideoLabels()
  const [failedSrc, setFailedSrc] = useState<string>()
  return failedSrc === src
    ? <p role="status" className={cn('grid place-items-center rounded-md bg-muted p-2 text-sm text-muted-foreground', className)}>
        {labels.previewFailed}
      </p>
    : <video key={src} src={src} aria-label={labels.preview} controls playsInline preload="metadata"
        onError={() => setFailedSrc(src)} className={cn('w-full rounded-md bg-black', className)} />
}

export function InteractiveVideoPicker({
  dramaId, sceneId, session, assetStore, selectedVideo, videoGen, onSelect,
}: InteractiveVideoPickerProps) {
  const { t } = useTranslation()
  const labels = useInteractiveVideoLabels()
  const [source, setSource] = useState<'project' | 'library'>('project')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState(selectedVideo)
  const [library, setLibrary] = useState<LibraryState>({ status: 'loading' })
  const [production, setProduction] = useState<ProductionState>({ status: 'loading' })
  const [productionAttempt, setProductionAttempt] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const previews = production.status === 'ready' ? production.previews : emptyPreviews
  const project = useMemo(() => projectVideoOptions(session, sceneId, labels.roll, previews), [session, sceneId, labels.roll, previews])
  const libraryReady = library.status === 'ready'

  useEffect(() => {
    if (!videoGen) return
    const controller = new AbortController()
    const request: typeof fetch = (input, init) => (videoGen.fetchFn ?? fetch)(input, { ...init, signal: controller.signal })
    void listRollVideoPreviews(videoGen.baseUrl, videoGen.dramaId, request, { includeHistory: true }).then((previews) => {
      if (!controller.signal.aborted) setProduction({ status: 'ready', previews })
    }).catch(() => {
      if (!controller.signal.aborted) setProduction({ status: 'error' })
    })
    return () => controller.abort()
  }, [videoGen, productionAttempt])

  useEffect(() => {
    if (source !== 'library' || libraryReady) return
    const controller = new AbortController()
    void loadLibraryVideoOptions(dramaId, controller.signal).then((options) => {
      if (!controller.signal.aborted) setLibrary({ status: 'ready', options })
    }).catch(() => {
      if (controller.signal.aborted) return
      setLibrary({ status: 'error' })
      controller.abort()
    })
    return () => controller.abort()
  }, [source, libraryReady, dramaId, attempt])

  function switchSource(next: typeof source) {
    if (next === source) return
    if (!libraryReady) setLibrary({ status: 'loading' })
    setSource(next)
    setSearch('')
  }

  const query = search.trim().toLocaleLowerCase()
  const sourceLabel = labels[source]
  const options = source === 'project' ? project : library.status === 'ready' ? library.options : []
  const visible = options.filter(({ selection, detail }) =>
    `${selection.title} ${detail}`.toLocaleLowerCase().includes(query))
  const previewRef = draft && interactiveVideoAssetRef({ kind: 'video', selectedVideo: draft })
  const productionStatus = source === 'project' && videoGen ? production.status : 'ready'

  return (
    <ReferencePicker
      title={labels.choose}
      description={labels.description}
      sourceLabel={t('imageReferences.sources')}
      sources={[
        { id: 'project', label: labels.project, icon: VideoCamera },
        { id: 'library', label: labels.library, icon: ImageIcon },
      ]}
      source={source}
      onSourceChange={switchSource}
      browser={(
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="shrink-0 border-b p-3">
            <Input type="search" aria-label={labels.search} placeholder={labels.search}
              value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div key={source} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            {productionStatus === 'loading' && <p role="status" className="mb-2 text-sm text-muted-foreground">{labels.projectLoading}</p>}
            {productionStatus === 'error' && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm text-muted-foreground">{labels.projectError}</p>
                <Button size="sm" variant="outline" onClick={() => {
                  setProduction({ status: 'loading' })
                  setProductionAttempt((value) => value + 1)
                }}>{labels.retry}</Button>
              </div>
            )}
            {source === 'library' && library.status === 'loading' ? (
              <p role="status" className="p-3 text-sm text-muted-foreground">{labels.loading}</p>
            ) : source === 'library' && library.status === 'error' ? (
              <div className="grid justify-items-start gap-2 p-3">
                <p role="alert" className="text-sm text-muted-foreground">{labels.error}</p>
                <Button size="sm" variant="outline" onClick={() => {
                  setLibrary({ status: 'loading' })
                  setAttempt((value) => value + 1)
                }}>{labels.retry}</Button>
              </div>
            ) : visible.length ? (
              <ul aria-label={sourceLabel} className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]">
                {visible.map(({ selection, detail }) => {
                  const { dramaId, assetId, title } = selection
                  const active = draft?.assetId === assetId && draft.dramaId === dramaId
                  const ref = interactiveVideoAssetRef({ kind: 'video', selectedVideo: selection })!
                  return (
                    <li key={ref} className="min-w-0">
                      <ReferencePickerCard title={title ?? assetId} description={detail} selected={active}
                        onSelect={() => setDraft(selection)} thumbnailClassName="aspect-video"
                        thumbnail={<VideoThumbnail src={interactiveVideoUrl(ref, assetStore)} lazy />}>
                        <span className="line-clamp-2 text-[11px] font-normal text-muted-foreground">{detail}</span>
                      </ReferencePickerCard>
                    </li>
                  )
                })}
              </ul>
            ) : productionStatus === 'ready' && (
              <p className="p-3 text-sm text-muted-foreground">
                {query ? labels.noMatches : source === 'project' ? labels.emptyProject : labels.emptyLibrary}
              </p>
            )}
          </div>
        </div>
      )}
      preview={draft && previewRef && (
        <aside className="flex min-w-0 shrink-0 items-center gap-3 border-t bg-muted/20 p-3 sm:w-56 sm:flex-col sm:items-stretch sm:border-s sm:border-t-0 lg:w-88">
          <InteractiveVideoPreview key={previewRef} src={interactiveVideoUrl(previewRef, assetStore)}
            className="aspect-video max-h-56 w-1/2 max-w-52 sm:w-full sm:max-w-none" />
          <p className="min-w-0 truncate text-sm font-medium" title={draft.title ?? draft.assetId}>{draft.title ?? draft.assetId}</p>
        </aside>
      )}
      footer={(
        <div className="flex justify-end gap-2">
          <DialogClose size="sm">{labels.cancel}</DialogClose>
          <Button size="sm" disabled={!draft} onClick={() => { if (draft) onSelect(draft) }}>{labels.confirm}</Button>
        </div>
      )}
    />
  )
}
