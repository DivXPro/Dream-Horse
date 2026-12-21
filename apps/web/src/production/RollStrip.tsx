import { useState } from 'react'
import { ArrowLineLeft, ArrowLineRight, Pencil, SlidersHorizontal as Settings2, Trash as Trash2 } from '@phosphor-icons/react'
import type { ArtStyle, InteractiveAspectRatio, ProductionRoll, ProductionSettings, ProductionShot, DramaSession } from '@dreamloom/script-core'
import { toast } from 'sonner'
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
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { VideoGenProviderDto } from '../videogen/api.js'
import { useTranslation } from '@/i18n'
import { rollShootSettings } from './reference-config.js'
import {
  ShootGenerationSettings,
  ShootStyleGrid,
  resolveShootProvider,
  type ShootSettingsPatch,
} from './ShootSettingsControls.js'
import { rollBudgetSec, rollDisplayName } from './flow-model.js'
import { RollTimeline, type RollTimelinePreview } from './RollTimeline.js'

export type RollStripItem = {
  roll: ProductionRoll
  index: number
  shots: ProductionShot[]
  preview?: RollTimelinePreview
}

type RollMove = Parameters<DramaSession['moveProductionRoll']>
type RollOrderStep = { before: string; after: string; undo: RollMove; redo: RollMove }
export type RollOrderHistory = Map<ProductionRoll['sceneId'], { steps: RollOrderStep[]; index: number }>

function orderKey(rolls: ProductionRoll[]): string {
  return JSON.stringify(rolls.map(({ id }) => id))
}

export function RollStrip({
  items,
  activeRollId,
  orderHistory,
  session,
  settings,
  fixedAspectRatio,
  artStyles,
  providers,
  defaultProvider,
  onSelect,
  onAdd,
  onInsert,
}: {
  items: RollStripItem[]
  activeRollId: string | null
  orderHistory: RollOrderHistory
  session: DramaSession
  settings: ProductionSettings
  fixedAspectRatio?: InteractiveAspectRatio | undefined
  artStyles: readonly ArtStyle[]
  providers: readonly VideoGenProviderDto[]
  defaultProvider: string | null
  onSelect(rollId: string): void
  onAdd(): void
  onInsert(rollId: string, edge: 'before' | 'after'): void
}) {
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [shootSettingsId, setShootSettingsId] = useState<string | null>(null)
  const sceneId = items[0]?.roll.sceneId
  const [history, setHistory] = useState(() => (sceneId && orderHistory.get(sceneId)) || { steps: [], index: 0 })
  const currentOrder = orderKey(items.map(({ roll }) => roll))
  const undoStep = history.steps[history.index - 1]
  const redoStep = history.steps[history.index]
  const confirmItem = items.find((item) => item.roll.id === confirmId) ?? null
  const shootSettingsItem = items.find((item) => item.roll.id === shootSettingsId) ?? null
  const effectiveShootSettings = shootSettingsItem
    ? rollShootSettings(shootSettingsItem.roll, settings, fixedAspectRatio)
    : null
  const provider = effectiveShootSettings ? resolveShootProvider(effectiveShootSettings, providers, defaultProvider) : undefined
  /** rollDisplayName 返回 { key, params }(转换规则 4),展示侧统一 t() 展开。 */
  const displayName = (roll: ProductionRoll, index: number): string => {
    const label = rollDisplayName(roll, index)
    return t(label.key, label.params)
  }

  const commitName = (item: RollStripItem, raw: string) => {
    setEditingId(null)
    const next = raw.trim()
    if (next === (item.roll.name ?? '') || (next === '' && item.roll.name === undefined)) return
    const latest = session.getProductionRoll(item.roll.id)
    if (!latest) return
    const updated = { ...latest }
    if (next === '') delete updated.name
    else updated.name = next
    session.upsertProductionRoll(updated)
  }

  const patchShootSettings = (rollId: ProductionRoll['id'], patch: ShootSettingsPatch) => {
    const latest = session.getProductionRoll(rollId)
    if (!latest) return
    const updated = { ...latest, ...patch }
    if (updated.artStyle === undefined) delete updated.artStyle
    if (updated.model === undefined) delete updated.model
    session.upsertProductionRoll(updated)
  }

  const remove = (item: RollStripItem) => {
    if (item.shots.length > 0) {
      setConfirmId(item.roll.id)
      return
    }
    session.deleteProductionRoll(item.roll.id)
    toast.success(t('production.roll.deleted', { name: displayName(item.roll, item.index) }))
  }

  const confirmRemove = () => {
    if (!confirmItem) return
    session.deleteProductionRoll(confirmItem.roll.id)
    toast.success(
      t('production.roll.deletedWithShots', {
        name: displayName(confirmItem.roll, confirmItem.index),
        count: confirmItem.shots.length,
      }),
    )
    setConfirmId(null)
  }

  const moveRoll = (...move: RollMove) => {
    if (!sceneId) return false
    const rolls = session.getProductionRollsByScene(sceneId)
    const index = rolls.findIndex(({ id }) => id === move[0])
    const next = rolls[index + 1]
    const neighbor = next ?? rolls[index - 1]
    if (index < 0 || !neighbor || !session.moveProductionRoll(...move)) return false
    const step: RollOrderStep = {
      before: orderKey(rolls),
      after: orderKey(session.getProductionRollsByScene(sceneId)),
      undo: [move[0], neighbor.id, next ? 'before' : 'after'],
      redo: move,
    }
    const previous = orderHistory.get(sceneId) ?? history
    const steps = previous.steps[previous.index - 1]?.after === step.before
      ? previous.steps.slice(0, previous.index)
      : []
    const nextHistory = { steps: [...steps, step], index: steps.length + 1 }
    orderHistory.set(sceneId, nextHistory)
    setHistory(nextHistory)
    return true
  }

  const applyOrderStep = (direction: 'undo' | 'redo') => {
    const step = direction === 'undo' ? undoStep : redoStep
    if (!sceneId || !step) return
    const expected = direction === 'undo' ? step.after : step.before
    if (orderKey(session.getProductionRollsByScene(sceneId)) !== expected) return
    if (session.moveProductionRoll(...step[direction])) {
      const nextHistory = { ...history, index: history.index + (direction === 'undo' ? -1 : 1) }
      orderHistory.set(sceneId, nextHistory)
      setHistory(nextHistory)
    }
  }

  return (
    <>
      <RollTimeline
        items={items.map((item) => {
          const { roll, index, shots } = item
          const name = displayName(roll, index)
          const durationMs = shots.reduce((sum, shot) => sum + Math.max(0, shot.durationMs ?? 0), 0)
          return {
            id: roll.id,
            name,
            durationMs,
            overBudget: durationMs > rollBudgetSec(roll) * 1000,
            preview: item.preview,
            editor: editingId === roll.id && (
              <Input
                autoFocus
                aria-label={t('production.roll.nameInput')}
                className="absolute top-0.5 left-1 z-3 h-7 w-[calc(100%-0.5rem)] min-w-0 bg-popover px-1.5 text-xs text-popover-foreground"
                defaultValue={roll.name ?? name}
                data-testid={`roll-name-input-${roll.id}`}
                {...NO_SUGGESTIONS}
                onBlur={(event) => commitName(item, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitName(item, event.currentTarget.value)
                  if (event.key === 'Escape') setEditingId(null)
                }}
              />
            ),
            menu: (
              <>
                <DropdownMenuItem
                  data-testid={`roll-insert-before-${roll.id}`}
                  onClick={() => onInsert(roll.id, 'before')}
                >
                  <ArrowLineLeft data-icon="inline-start" />
                  {t('production.roll.insertBefore')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid={`roll-insert-after-${roll.id}`}
                  onClick={() => onInsert(roll.id, 'after')}
                >
                  <ArrowLineRight data-icon="inline-start" />
                  {t('production.roll.insertAfter')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid={`roll-shoot-settings-${roll.id}`}
                  onClick={() => setShootSettingsId(roll.id)}
                >
                  <Settings2 data-icon="inline-start" />
                  {t('production.roll.shootSettings')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid={`roll-rename-${roll.id}`}
                  onClick={() => setTimeout(() => setEditingId(roll.id), 0)}
                >
                  <Pencil data-icon="inline-start" />
                  {t('production.roll.rename')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  data-testid={`roll-delete-${roll.id}`}
                  onClick={() => remove(item)}
                >
                  <Trash2 data-icon="inline-start" />
                  {t('production.roll.delete')}
                </DropdownMenuItem>
              </>
            ),
          }
        })}
        activeId={activeRollId}
        canUndo={undoStep?.after === currentOrder}
        canRedo={redoStep?.before === currentOrder}
        onUndo={() => applyOrderStep('undo')}
        onRedo={() => applyOrderStep('redo')}
        onSelect={onSelect}
        onAdd={onAdd}
        onMove={moveRoll}
      />

      <Dialog
        open={shootSettingsItem !== null}
        onOpenChange={(open) => !open && setShootSettingsId(null)}
      >
        {shootSettingsItem && effectiveShootSettings && (
          <DialogContent
            className="max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-[48rem] overflow-y-auto"
            data-testid={`roll-shoot-settings-dialog-${shootSettingsItem.roll.id}`}
          >
            <DialogHeader>
              <DialogTitle>{t('production.roll.shootSettings')}</DialogTitle>
              <DialogDescription>
                {t('production.roll.settingsDesc', {
                  name: displayName(shootSettingsItem.roll, shootSettingsItem.index),
                })}
              </DialogDescription>
            </DialogHeader>
            <section className="overflow-hidden rounded-xl border border-border/60">
              <ShootStyleGrid
                heading={<h3 className="text-sm font-medium">{t('production.shootSettings.styleHeading')}</h3>}
                rollId={shootSettingsItem.roll.id}
                settings={effectiveShootSettings}
                artStyles={artStyles}
                inherited={shootSettingsItem.roll.artStyle === undefined}
                onChange={(patch) => patchShootSettings(shootSettingsItem.roll.id, patch)}
              />
            </section>
            <ShootGenerationSettings
              rollId={shootSettingsItem.roll.id}
              settings={effectiveShootSettings}
              fixedAspectRatio={fixedAspectRatio}
              provider={provider}
              providers={providers}
              onChange={(patch) => patchShootSettings(shootSettingsItem.roll.id, patch)}
            />
          </DialogContent>
        )}
      </Dialog>

      <AlertDialog open={confirmItem !== null} onOpenChange={(open) => !open && setConfirmId(null)}>
        <AlertDialogContent data-testid={confirmItem ? `roll-confirm-${confirmItem.roll.id}` : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('production.roll.delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('production.roll.deleteDetail', { count: confirmItem?.shots.length ?? 0 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid={confirmItem ? `roll-confirm-delete-${confirmItem.roll.id}` : undefined}
              onClick={confirmRemove}
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
