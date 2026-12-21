import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Cube as Box, DotsThree as MoreHorizontal, Pencil, Plus, ArrowSquareOut as SquareArrowOutUpRight, Trash as Trash2, UploadSimple as Upload } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { AssetStore, EntityStore, Set, StageSceneDocument, StageSceneSummary } from '@dreamloom/script-core'
import { StageCatalogVersion } from '../realtime/useEntityEvents.js'
import { appConfig } from '../config.js'
import { useHashRoute } from '../router.js'
import {
  createStageScene,
  deleteStageScene,
  duplicateStageScene,
  getStageScene,
  listStageScenes,
  publishStageScene,
  updateStageScene,
} from '../stage/api.js'
import type { StageApiOptions } from '../stage/api.js'
import { waitForStageSceneExit } from '../stage/sceneExit.js'
import { Button } from '@/components/ui/button'
import { StageSceneCard, sceneGridClass } from '../stage/StageSceneCard.js'
import { SceneNameDialog } from '../stage/SceneNameDialog.js'
import { StageCatalogLoading } from '../stage/StageCatalogLoading.js'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n'
import { UiError, errorText } from '@/i18n/ui-error'
import type { TFunction } from 'i18next'

type DramaStageViewProps = {
  dramaId: string
  entityStore?: EntityStore | undefined
  assetStore?: AssetStore | undefined
  fetchFn?: typeof fetch
}

const sceneNameMaxLength = 120

function apiOptions(dramaId: string, fetchFn?: typeof fetch): StageApiOptions {
  return {
    baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''),
    dramaId,
    ...(fetchFn ? { fetchFn } : {}),
  }
}

function errorMessage(error: unknown, t: TFunction): string {
  return error instanceof Error ? errorText(error, t) : t('stage.operationFailed')
}

async function waitForSceneSave() {
  const exit = await waitForStageSceneExit()
  if (!exit.ok) {
    throw exit.error instanceof Error ? exit.error : new UiError('stage.views.drama.exitSaveFailed')
  }
}

export function DramaStageView({ dramaId, entityStore, assetStore, fetchFn }: DramaStageViewProps) {
  const catalogVersion = useContext(StageCatalogVersion)
  const { navigate } = useHashRoute()
  const { t, i18n } = useTranslation()
  const [entityVersion, setEntityVersion] = useState(0)
  const [scenes, setScenes] = useState<StageSceneSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<StageSceneSummary | null>(null)
  const [duplicateTarget, setDuplicateTarget] = useState<StageSceneSummary | null>(null)
  const copySuffix = t('stage.views.drama.copySuffix')
  const [confirmation, setConfirmation] = useState<{
    action: 'delete' | 'publish'
    scene: StageSceneSummary
  } | null>(null)
  const [confirmationPending, setConfirmationPending] = useState(false)
  const [confirmationError, setConfirmationError] = useState<string | null>(null)

  useEffect(() => {
    if (!entityStore) return
    const update = () => setEntityVersion((version) => version + 1)
    const unsubscribe = entityStore.subscribe(update)
    update()
    return unsubscribe
  }, [entityStore])

  const setsByScene = useMemo(() => {
    const groups = new Map<string, Set[]>()
    for (const set of entityStore?.getSets() ?? []) {
      if (!set.stageSceneId) continue
      const sets = groups.get(set.stageSceneId)
      if (sets) sets.push(set)
      else groups.set(set.stageSceneId, [set])
    }
    return groups
  }, [entityStore, entityVersion])
  const listFormat = new Intl.ListFormat(i18n.resolvedLanguage ?? i18n.language)

  const loadVersion = useRef(0)
  const loadScenes = useCallback(async () => {
    const version = ++loadVersion.current
    setLoading(true)
    setLoadError(null)
    try {
      const next = await listStageScenes(apiOptions(dramaId, fetchFn))
      if (version === loadVersion.current) setScenes(next)
    } catch (error) {
      if (version === loadVersion.current) setLoadError(errorMessage(error, t))
    } finally {
      if (version === loadVersion.current) setLoading(false)
    }
  }, [fetchFn, dramaId, t])

  useEffect(() => {
    void loadScenes()
  }, [loadScenes, catalogVersion])

  const create = async (name: string) => {
    const created = await createStageScene({ ...apiOptions(dramaId, fetchFn), protocol: 4 }, name)
    setScenes((current) => [...current, created])
    toast.success(t('stage.views.drama.created', { name: created.name }))
  }

  const rename = async (name: string) => {
    if (!renameTarget) return
    const options = apiOptions(dramaId, fetchFn)
    const current: StageSceneDocument = await getStageScene(options, renameTarget.id)
    const updated = await updateStageScene(options, renameTarget.id, {
      name,
      state: current.state,
      expectedRevision: current.revision,
    })
    setScenes((items) => items.map((item) => item.id === updated.id ? updated : item))
    toast.success(t('stage.views.drama.renamed'))
  }

  const duplicate = async (name: string) => {
    if (!duplicateTarget) return
    await waitForSceneSave()
    const created = await duplicateStageScene(apiOptions(dramaId, fetchFn), duplicateTarget.id, name)
    setScenes((items) => [...items, created])
    toast.success(t('stage.views.drama.duplicated', { name: created.name }))
  }

  const confirm = async () => {
    if (!confirmation || confirmationPending) return
    setConfirmationPending(true)
    setConfirmationError(null)
    try {
      const options = apiOptions(dramaId, fetchFn)
      if (confirmation.action === 'delete') {
        await deleteStageScene(options, confirmation.scene.id)
        setScenes((items) => items.filter((item) => item.id !== confirmation.scene.id))
        toast.success(t('stage.views.drama.deleted', { name: confirmation.scene.name }))
      } else {
        await waitForSceneSave()
        await publishStageScene(options, confirmation.scene.id)
        toast.success(t('stage.views.drama.published', { name: confirmation.scene.name }))
      }
      setConfirmation(null)
    } catch (error) {
      setConfirmationError(errorText(error, t))
    } finally {
      setConfirmationPending(false)
    }
  }

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto w-full max-w-6xl px-6 py-8 sm:px-10">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">DREAMLOOM STAGE</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t('stage.views.drama.title')}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t('stage.views.drama.subtitle')}</p>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => setCreateOpen(true)}><Plus data-icon="inline-start" />{t('stage.views.drama.newScene')}</Button>
          </div>
        </div>

        {loadError ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void loadScenes()}>{t('common.retry')}</Button>
          </div>
        ) : loading ? (
          <StageCatalogLoading
            variant="drama-scene"
            label={t('stage.views.drama.loading')}
            listLabel={t('stage.views.drama.sceneListAria')}
          />
        ) : scenes.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-card/50 px-5 py-16 text-center">
            <Box className="mx-auto size-7 text-muted-foreground" />
            <p className="mt-3 text-sm font-medium">{t('stage.views.drama.emptyTitle')}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('stage.views.drama.emptyDesc')}</p>
            <Button className="mt-4" onClick={() => setCreateOpen(true)}><Plus data-icon="inline-start" />{t('stage.views.drama.newScene')}</Button>
          </div>
        ) : (
          <div role="list" aria-label={t('stage.views.drama.sceneListAria')} className={sceneGridClass}>
            {scenes.map((scene) => {
              const sets = setsByScene.get(scene.id)
              const binding = sets && t('stage.views.drama.boundSets', { names: listFormat.format(sets.map((set) => set.name)) })
              const cover = sets?.find((set) => set.imageAssetId)
              return (
                <StageSceneCard
                  key={scene.id}
                  scene={scene}
                  binding={binding}
                  scout={assetStore && cover?.imageAssetId
                    ? { url: assetStore.url(cover.imageAssetId), name: cover.name }
                    : undefined}
                  onOpen={() => navigate({ name: 'stageEditor', sceneId: scene.id })}
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button variant="ghost" size="icon" aria-label={t('stage.views.drama.sceneMenuAria', { name: scene.name })}>
                          <MoreHorizontal weight="bold" className="size-5" />
                        </Button>
                      }
                    />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => navigate({ name: 'stageEditor', sceneId: scene.id })}>
                        <SquareArrowOutUpRight />
                        {t('stage.views.drama.menuOpen')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setRenameTarget(scene)}>
                        <Pencil />
                        {t('stage.views.drama.menuRename')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setDuplicateTarget(scene)}>
                        <Copy />
                        {t('stage.views.drama.duplicate')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => {
                        setConfirmationError(null)
                        setConfirmation({ action: 'publish', scene })
                      }}><Upload />{t('stage.views.drama.menuPublish')}</DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                          setConfirmationError(null)
                          setConfirmation({ action: 'delete', scene })
                        }}
                      >
                        <Trash2 />
                        {t('common.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </StageSceneCard>
              )
            })}
          </div>
        )}
      </div>

      {createOpen && (
        <SceneNameDialog
          title={t('stage.views.drama.createTitle')}
          description={t('stage.views.drama.createDesc')}
          submitLabel={t('stage.views.drama.createSubmit')}
          onClose={() => setCreateOpen(false)}
          onSubmit={create}
        />
      )}
      {renameTarget && (
        <SceneNameDialog
          key={renameTarget.id}
          title={t('stage.views.drama.renameTitle')}
          description={t('stage.views.drama.renameDesc')}
          initialName={renameTarget.name}
          submitLabel={t('common.save')}
          onClose={() => setRenameTarget(null)}
          onSubmit={rename}
        />
      )}
      {duplicateTarget && (
        <SceneNameDialog
          key={duplicateTarget.id}
          title={t('stage.views.drama.duplicate')}
          description={t('stage.views.drama.duplicateDesc')}
          initialName={duplicateTarget.name.slice(0, sceneNameMaxLength - copySuffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + copySuffix}
          submitLabel={t('stage.views.drama.duplicate')}
          onClose={() => setDuplicateTarget(null)}
          onSubmit={duplicate}
        />
      )}
      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => { if (!open && !confirmationPending) setConfirmation(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.action === 'delete' ? t('stage.views.drama.deleteTitle') : t('stage.views.drama.publishTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation?.action === 'delete'
                ? t('stage.views.drama.deleteDesc')
                : t('stage.views.drama.publishDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmationError && <p role="alert" className="text-sm text-destructive">{confirmationError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmationPending}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant={confirmation?.action === 'delete' ? 'destructive' : 'default'}
              disabled={confirmationPending}
              onClick={() => void confirm()}
            >
              {confirmationPending
                ? t('stage.views.drama.working')
                : confirmation?.action === 'delete'
                  ? t('common.delete')
                  : t('stage.views.drama.publishAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
