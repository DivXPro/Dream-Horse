import { useEffect, useState } from 'react'
import { Cube } from '@phosphor-icons/react'
import type { StageSceneSummary } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n'
import { appConfig } from '../config.js'
import { errorText } from '../i18n/ui-error.js'
import { useAppRuntime } from '../runtime.js'
import { listStageScenes } from './api.js'

export function useStageSceneOptions(enabled = true) {
  const { dramaId } = useAppRuntime()
  const [scenes, setScenes] = useState<StageSceneSummary[]>()
  const [error, setError] = useState<unknown>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let active = true
    setError(undefined)
    void listStageScenes({ baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), dramaId }).then(
      (results) => { if (active) setScenes(results) },
      (cause: unknown) => { if (active) setError(cause) },
    )
    return () => { active = false }
  }, [dramaId, enabled, attempt])

  return { scenes, error, retry: () => setAttempt((value) => value + 1) }
}

export function StageScenePicker({ title, description, options, onClose, onSelect, statusFor, onCreate }: {
  title: string
  description: string
  options: ReturnType<typeof useStageSceneOptions>
  onClose(): void
  onSelect(scene: StageSceneSummary): void
  statusFor?(id: string): string | undefined
  onCreate?(): void
}) {
  const { t } = useTranslation()
  const { scenes, error, retry } = options
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent data-dl-mention-aux="">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">{errorText(error, t)}</p>
            <Button variant="outline" size="sm" onClick={retry}>{t('common.retry')}</Button>
          </div>
        ) : !scenes ? (
          <p role="status" className="py-3 text-sm text-muted-foreground">{t('stage.views.drama.loading')}</p>
        ) : scenes.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">{t('stage.views.drama.emptyTitle')}</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto py-1">
            {scenes.map((scene) => {
              const status = statusFor?.(scene.id)
              return (
                <li key={scene.id}>
                  <Button variant="ghost" className="w-full justify-start" onClick={() => onSelect(scene)}>
                    <Cube className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-left">{scene.name}</span>
                    {status && <span className="text-xs text-muted-foreground">{status}</span>}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>{t('common.cancel')}</DialogClose>
          {onCreate && <Button onClick={onCreate}>{t('stage.views.drama.newScene')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
