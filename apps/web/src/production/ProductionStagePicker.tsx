import { useEffect, useState } from 'react'
import { Cube } from '@phosphor-icons/react'
import type { StageSceneSummary } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n'
import { appConfig } from '../config.js'
import { errorText } from '../i18n/ui-error.js'
import { useAppRuntime } from '../runtime.js'
import { listStageScenes } from '../stage/api.js'
import { useProductionFlow } from './flow-context.js'
import type { CanvasPoint } from './card-placement.js'

export function ProductionStagePicker({ onClose, onSelect, getPosition }: {
  onClose(): void
  onSelect(nodeId: string, existing: boolean): void
  getPosition(): CanvasPoint | undefined
}) {
  const { t } = useTranslation()
  const { dramaId } = useAppRuntime()
  const { currentRoll: { roll }, session } = useProductionFlow()
  const [scenes, setScenes] = useState<StageSceneSummary[]>()
  const [error, setError] = useState<unknown>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setError(undefined)
    void listStageScenes({ baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), dramaId }).then(
      (results) => { if (active) setScenes(results) },
      (cause: unknown) => { if (active) setError(cause) },
    )
    return () => { active = false }
  }, [dramaId, attempt])

  function selectStage(scene: StageSceneSummary) {
    const latest = session.getProductionRoll(roll.id)
    if (!latest) return
    const nodeId = `stage:${scene.id}`
    const existing = latest.stageNodes?.some((node) => node.id === scene.id) === true
    if (!existing) {
      const position = getPosition()
      session.upsertProductionRoll({
        ...latest,
        stageNodes: [...(latest.stageNodes ?? []), { id: scene.id, name: scene.name, createdAt: Date.now() }],
        ...(position ? { nodePositions: { ...latest.nodePositions, [nodeId]: position } } : {}),
      })
    }
    onSelect(nodeId, existing)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('production.media.addStage')}</DialogTitle>
          <DialogDescription>{t('production.media.pickStage')}</DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">{errorText(error, t)}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
              {t('common.retry')}
            </Button>
          </div>
        ) : !scenes ? (
          <p role="status" className="py-3 text-sm text-muted-foreground">{t('stage.views.drama.loading')}</p>
        ) : scenes.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">{t('stage.views.drama.emptyTitle')}</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto py-1">
            {scenes.map((scene) => {
              const added = roll.stageNodes?.some((node) => node.id === scene.id)
              return (
                <li key={scene.id}>
                  <Button
                    variant="ghost"
                    className="w-full justify-start"
                    onClick={() => selectStage(scene)}
                  >
                    <Cube className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-left">{scene.name}</span>
                    {added && <span className="text-xs text-muted-foreground">{t('production.media.locateStage')}</span>}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>{t('common.cancel')}</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
