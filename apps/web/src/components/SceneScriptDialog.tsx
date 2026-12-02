import { useMemo, useState } from 'react'
import { FileText, TextAlignCenter, TextAlignLeft, X } from '@phosphor-icons/react'
import { createDramaSession } from '@dreamloom/script-core'
import type { SceneProjection, ScriptFormat } from '@dreamloom/script-core'
import { deriveSceneNumber, ScriptEditor } from '@dreamloom/script-react'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'

const previewControlClass = 'bg-white/20 text-white hover:bg-white/35 hover:text-white'
const formatOptions = [
  { format: 'hollywood', label: 'script.infoPanel.hollywood', Icon: TextAlignCenter },
  { format: 'asian', label: 'script.infoPanel.asian', Icon: TextAlignLeft },
] as const

type SceneScriptProps = {
  scene: SceneProjection
  previousScene: SceneProjection | null
}

export function SceneScriptDialog({ scene, previousScene }: SceneScriptProps) {
  const { session } = useAppRuntime()
  const { t } = useTranslation()
  const [format, setFormat] = useState(() => session.getPreferredFormat())
  const title = t('storyboard.canvas.sceneScript')

  return (
    <Dialog onOpenChange={(open) => { if (open) setFormat(session.getPreferredFormat()) }}>
      <DialogTrigger render={
        <IconTooltipButton label={title} side="bottom" variant="outline" size="icon-lg">
          <FileText className="size-[18px]" />
        </IconTooltipButton>
      } />
      <DialogContent
        overlayClassName="bg-black/80 duration-200 supports-backdrop-filter:backdrop-blur-none motion-reduce:animate-none"
        className="flex w-[54rem] max-w-[calc(100dvw-2rem)] items-start gap-3 bg-transparent p-0 ring-0 duration-200 data-open:zoom-in-100 data-closed:zoom-out-100 motion-reduce:animate-none sm:max-w-[calc(100dvw-4rem)]"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="min-w-0 flex-1 overflow-clip rounded-md has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-white/70">
          <div
            role="region"
            aria-label={title}
            tabIndex={0}
            className="scene-script-reader max-h-[calc(100dvh-2rem)] overflow-x-hidden overflow-y-auto overscroll-contain focus-visible:outline-none sm:max-h-[calc(100dvh-4rem)]"
          >
            <SceneScriptPreview scene={scene} previousScene={previousScene} format={format} />
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-2">
          <div role="group" aria-label={t('script.infoPanel.format')} className="flex flex-col gap-2">
            {formatOptions.map(({ format: option, label, Icon }) => (
              <IconTooltipButton
                key={option}
                label={t(label)}
                side="left"
                size="icon-xl"
                className={`${previewControlClass} aria-pressed:bg-white/45 aria-pressed:hover:bg-white/50`}
                aria-pressed={format === option}
                onClick={() => setFormat(option)}
              >
                <Icon />
              </IconTooltipButton>
            ))}
          </div>
          <DialogClose render={
            <IconTooltipButton label={t('media.imageArea.close')} side="left" size="icon-xl" className={previewControlClass}>
              <X />
            </IconTooltipButton>
          } />
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SceneScriptPreview({ scene, previousScene, format }: SceneScriptProps & { format: ScriptFormat }) {
  const { session, entityStore } = useAppRuntime()
  const { episodeId } = scene
  const preview = useMemo(() => {
    const ids = new Set([scene.headingBlockId, ...scene.blockIds])
    const blocks = session.getEpisodeBlocks(episodeId).filter((block) => ids.has(block.blockId))
    const config = session.getFormatConfig()
    const sceneNumber = deriveSceneNumber(previousScene, scene, scene.order, config)

    // ScriptEditor stores its format in the session so its structured fields stay in sync.
    const readingSession = createDramaSession({
      dramaId: session.dramaId,
      episodes: { [episodeId]: { episodeId, title: session.getEpisodeTitle(episodeId) ?? '', blocks } },
    }, session.primaryLanguage)
    readingSession.setFormatConfig({
      ...config,
      showSceneNumbers: config.showSceneNumbers && sceneNumber !== null,
      startSceneNumber: sceneNumber ?? config.startSceneNumber,
    })
    return readingSession
  }, [episodeId, previousScene, scene, session])

  return <ScriptEditor session={preview} episodeId={episodeId} format={format} lease={null} entityDictionary={entityStore} />
}
