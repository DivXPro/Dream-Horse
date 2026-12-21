import { useState } from 'react'
import { FilmStrip } from '@phosphor-icons/react'
import type { InteractiveNode } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { VideoThumbnail } from '@/components/VideoThumbnail'
import { useAppRuntime } from '../runtime.js'
import { InteractiveVideoPicker } from './InteractiveVideoPicker.js'
import { useInteractiveVideoLabels } from './interactive-video-labels.js'
import { interactiveVideoAssetRef, interactiveVideoUrl, sceneVideoAssetId } from './interactive-video-source.js'

export type InteractiveVideoFieldProps = {
  node: InteractiveNode
  onChange: (media: InteractiveNode['media']) => void
}

export function InteractiveVideoField({ node, onChange }: InteractiveVideoFieldProps) {
  const { dramaId, session, assetStore, videoGen } = useAppRuntime()
  const labels = useInteractiveVideoLabels()
  const [openFor, setOpenFor] = useState<string>()
  const { media } = node

  const scope = JSON.stringify([dramaId, node.id])
  const open = openFor === scope
  const rolls = session.getProductionRollsByScene(node.sceneId)
  const automatic = sceneVideoAssetId(rolls)
  const selected = media?.selectedVideo
  const ref = interactiveVideoAssetRef(media, () => automatic)
  const thumbnailUrl = ref && interactiveVideoUrl(ref, assetStore)
  const title = selected
    ? selected.title || selected.assetId
    : rolls[0]?.videoNodes?.find(({ assetId }) => assetId === automatic)?.name
  const status = selected ? labels.selected
    : automatic ? rolls[0]?.videoSelectedAssetId ? labels.selectedTake : labels.automatic : labels.legacy

  return (
    <section aria-label={labels.source} className="grid min-w-0 gap-2">
      <p className="text-xs font-medium">{labels.source}</p>
      <Dialog open={open} onOpenChange={(next) => setOpenFor(next ? scope : undefined)}>
        {thumbnailUrl ? (
          <div className="grid min-w-0 gap-2 rounded-lg border border-border/75 p-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <VideoThumbnail key={thumbnailUrl} src={thumbnailUrl} className="w-20 shrink-0" />
              <div className="min-w-0">
                {title && <p className="truncate text-xs font-medium" title={title}>{title}</p>}
                <p className="text-xs text-muted-foreground">{status}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              <DialogTrigger render={<Button variant="outline" size="sm" type="button" />}>
                <FilmStrip data-icon="inline-start" />{selected ? labels.replace : labels.choose}
              </DialogTrigger>
              {media && selected && <Button variant="ghost" size="sm" onClick={() => {
                const { selectedVideo: _selection, ...automaticMedia } = media
                onChange(automaticMedia)
              }}>{labels.reset}</Button>}
            </div>
          </div>
        ) : (
          <DialogTrigger aria-label={labels.choose} aria-description={labels.emptyHint} render={
            <Button variant="outline" type="button"
              className="h-auto min-w-0 justify-start gap-2.5 rounded-lg border-dashed px-3 py-3 text-start whitespace-normal" />
          }>
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
              <FilmStrip aria-hidden="true" />
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span className="text-[13px]">{labels.choose}</span>
              <span className="text-xs font-normal text-muted-foreground">{labels.emptyHint}</span>
            </span>
          </DialogTrigger>
        )}
        {open && <InteractiveVideoPicker key={scope} dramaId={dramaId} sceneId={node.sceneId}
          session={session} assetStore={assetStore} selectedVideo={selected} videoGen={videoGen}
          onSelect={(selection) => {
            onChange({ ...media, kind: 'video', selectedVideo: selection })
            setOpenFor(undefined)
          }} />}
      </Dialog>
    </section>
  )
}
