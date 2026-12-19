import { useRef, useState } from 'react'
import { ArrowUpRight, ChatCircleDots, Cube, DotsThree, LinkBreak } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { SetId } from '@dreamloom/script-core'
import { CardContent, CardFooter } from '@/components/ui/card'
import { Button, buttonVariants } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import { appConfig } from '../config.js'
import { buildHash } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { StageCoverImage } from '../stage/StageCoverImage.js'
import { SceneNameDialog } from '../stage/SceneNameDialog.js'
import { createStageScene } from '../stage/api.js'
import { StageScenePicker, useStageSceneOptions } from '../stage/StageScenePicker.js'

export function SetStageBinding({ setId, sceneId, onReference }: {
  setId: SetId
  sceneId?: string | undefined
  onReference?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  const { dramaId, entityStore, assetStore } = useAppRuntime()
  const set = entityStore.getSet(setId)
  const [selecting, setSelecting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const createdScene = useRef<{ name: string; id: string } | null>(null)
  const bound = sceneId !== undefined
  const options = useStageSceneOptions(bound || selecting)
  const scene = options.scenes?.find((item) => item.id === sceneId)
  const bindLabel = t(bound ? 'entity.setStage.replace' : 'entity.setStage.bind')

  async function bind(next: string | null) {
    setSelecting(false)
    if (next === sceneId) return
    setSaving(true)
    try {
      await entityStore.bindSetStage(setId, next)
    } catch {
      toast.error(t('entity.setStage.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function create(name: string) {
    let created = createdScene.current
    if (!created || created.name !== name) {
      const scene = await createStageScene({ baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), dramaId, protocol: 4 }, name)
      created = { name, id: scene.id }
      createdScene.current = created
      options.retry()
    }
    try {
      await entityStore.bindSetStage(setId, created.id)
    } catch {
      throw new UiError('entity.setStage.saveFailed')
    }
    createdScene.current = null
  }

  return (
    <>
      <div className="p-2">
        <div className="dl-entity-card-media relative aspect-video w-full overflow-hidden rounded-2xl bg-muted/40">
          {scene ? (
            <div className="absolute inset-0">
              <StageCoverImage
                key={scene.id}
                dramaId={dramaId}
                sceneId={scene.id}
                version={scene.coverVersion ?? null}
                scout={set?.imageAssetId ? { url: assetStore.url(set.imageAssetId), name: set.name } : undefined}
                className="size-full object-cover"
              >
                <img src="/production/studio-scene.svg" alt="" className="size-full object-contain" />
              </StageCoverImage>
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Cube className="size-10" weight="light" />
              <p className="text-sm">{t(!bound ? 'entity.setStage.unbound' : options.error || options.scenes
                ? 'entity.setStage.unavailable' : 'stage.views.drama.loading')}</p>
            </div>
          )}
        </div>
      </div>
      <CardContent className="flex flex-1 flex-col gap-2 pt-1">
        <div className="truncate text-sm font-semibold" title={set?.name}>{set?.name}</div>
        {scene && scene.name !== set?.name && (
          <p className="truncate text-[13px] text-muted-foreground" title={scene.name}>{scene.name}</p>
        )}
      </CardContent>
      <CardFooter className="nodrag flex-wrap gap-2">
        {bound ? (
          <>
            {scene ? (
              <a
                className={buttonVariants({ size: 'xs', variant: 'default', className: 'min-w-0 flex-1' })}
                href={buildHash({ name: 'stageEditor', dramaId, sceneId: scene.id })}
                aria-label={t('stage.views.drama.openSceneAria', { name: scene.name })}
              >
                {t('stage.views.drama.menuOpen')}
                <ArrowUpRight data-icon="inline-end" />
              </a>
            ) : (
              <Button
                size="xs"
                variant="default"
                className="min-w-0 flex-1"
                disabled
                title={t(options.error || options.scenes ? 'entity.setStage.unavailable' : 'stage.views.drama.loading')}
              >
                {t('stage.views.drama.menuOpen')}
              </Button>
            )}
            <Button size="xs" variant="outline" className="min-w-0 flex-1" disabled={saving} onClick={() => setSelecting(true)}>
              {bindLabel}
            </Button>
          </>
        ) : (
          <>
            <Button size="xs" variant="default" className="min-w-0 flex-1" disabled={saving} onClick={() => setSelecting(true)}>
              {bindLabel}
            </Button>
            <Button size="xs" variant="outline" className="min-w-0 flex-1" disabled={saving} onClick={() => setCreating(true)}>
              {t('stage.views.drama.newScene')}
            </Button>
          </>
        )}
        {(bound || onReference) && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="xs" variant="outline" className="w-7 shrink-0 px-0" disabled={saving} aria-label={t('entity.setStage.tab')} />}>
              <DotsThree className="size-4" weight="bold" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-max" data-dl-mention-aux="">
              {onReference && (
                <DropdownMenuItem onClick={onReference}>
                  <ChatCircleDots />
                  {t('stage.editor.referenceInChat')}
                </DropdownMenuItem>
              )}
              {bound && (
                <DropdownMenuItem variant="destructive" onClick={() => void bind(null)}>
                  <LinkBreak />
                  {t('entity.setStage.unbind')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </CardFooter>
      {selecting && (
        <StageScenePicker
          title={bindLabel}
          description={t('entity.setStage.pick')}
          options={options}
          onClose={() => setSelecting(false)}
          onSelect={(selected) => void bind(selected.id)}
        />
      )}
      {creating && (
        <SceneNameDialog
          title={t('stage.views.drama.createTitle')}
          description={t('entity.setStage.createDesc')}
          initialName={set?.name ?? ''}
          submitLabel={t('stage.views.drama.createSubmit')}
          onClose={() => { setCreating(false); createdScene.current = null }}
          onSubmit={create}
        />
      )}
    </>
  )
}
