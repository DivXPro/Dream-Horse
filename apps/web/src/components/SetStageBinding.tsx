import { useRef, useState } from 'react'
import { ArrowUpRight, Cube, Plus } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { SetId } from '@dreamloom/script-core'
import { Button, buttonVariants } from '@/components/ui/button'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import { appConfig } from '../config.js'
import { buildHash } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { StageCoverImage } from '../stage/StageCoverImage.js'
import { SceneNameDialog } from '../stage/SceneNameDialog.js'
import { createStageScene } from '../stage/api.js'
import { StageScenePicker, useStageSceneOptions } from '../stage/StageScenePicker.js'

export function SetStageBinding({ setId, sceneId }: { setId: SetId; sceneId?: string | undefined }) {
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
      const scene = await createStageScene({ baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), dramaId }, name)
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
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-2xl bg-muted/60 px-3 text-center">
      {scene ? (
        <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl">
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
      ) : <Cube className="size-9 text-muted-foreground" weight="light" />}
      <p className="max-w-full truncate text-sm font-medium" title={scene?.name}>
        {scene?.name ?? t(!bound ? 'entity.setStage.unbound' : options.error || options.scenes
          ? 'entity.setStage.unavailable' : 'stage.views.drama.loading')}
      </p>
      <div className="nodrag flex flex-wrap justify-center gap-1.5">
        {scene && (
          <a className={buttonVariants({ size: 'xs', variant: 'outline' })}
            href={buildHash({ name: 'stageEditor', dramaId, sceneId: scene.id })}
            aria-label={t('stage.views.drama.openSceneAria', { name: scene.name })}
          >
            {t('stage.views.drama.menuOpen')}
            <ArrowUpRight data-icon="inline-end" />
          </a>
        )}
        <Button size="xs" variant="outline" disabled={saving} onClick={() => setSelecting(true)}>{bindLabel}</Button>
        <Button size="xs" variant="outline" disabled={saving} onClick={() => setCreating(true)}>
          <Plus data-icon="inline-start" />{t('stage.views.drama.createTitle')}
        </Button>
        {bound && (
          <Button size="xs" variant="ghost" disabled={saving} onClick={() => void bind(null)}>{t('entity.setStage.unbind')}</Button>
        )}
      </div>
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
    </div>
  )
}
