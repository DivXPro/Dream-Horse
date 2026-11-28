import { useState } from 'react'
import { DotsThree as Ellipsis, FilmStrip as Film, Pencil, Plus, SlidersHorizontal as Settings2, Trash as Trash2 } from '@phosphor-icons/react'
import type { ArtStyle, ProductionRoll, ProductionSettings, ProductionShot, DramaSession } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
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
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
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
  type ShootSettingsPatch,
} from './ShootSettingsControls.js'
import { rollBudgetSec, rollDisplayName, rollTotalSec } from './flow-model.js'

export type RollStripItem = {
  roll: ProductionRoll
  /** 场内顺序(1 起),用于默认名「胶片 N」。 */
  index: number
  /** 卷内分镜(时长 badge 与删除确认计数)。 */
  shots: ProductionShot[]
}

const filmPerforationStyle = {
  background:
    'repeating-linear-gradient(90deg, var(--background) 0 8px, transparent 8px 20px)',
}

/**
 * 胶片卡条(整条横向拟态胶片,上下齿孔连续):每卷占一个画格 = 名称(点击改名)
 * + Σ时长/15s badge(超标红)+ 菜单(重命名/删除);点击画格选中该卷,画布
 * 只画选中的这一卷。末尾「+ 添加胶片」空画格手动追加。空卷一键删,非空卷
 * 二次确认后连分镜一起删。
 */
export function RollStrip({
  items,
  activeRollId,
  session,
  settings,
  artStyles,
  provider,
  onSelect,
  onAdd,
}: {
  items: RollStripItem[]
  activeRollId: string | null
  session: DramaSession
  settings: ProductionSettings
  artStyles: readonly ArtStyle[]
  provider: VideoGenProviderDto | undefined
  onSelect(rollId: string): void
  onAdd(): void
}) {
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [shootSettingsId, setShootSettingsId] = useState<string | null>(null)
  const confirmItem = items.find((item) => item.roll.id === confirmId) ?? null
  const shootSettingsItem = items.find((item) => item.roll.id === shootSettingsId) ?? null
  const effectiveShootSettings = shootSettingsItem
    ? rollShootSettings(shootSettingsItem.roll, settings)
    : null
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

  return (
    <div
      aria-label={t('production.roll.strip')}
      data-testid="roll-strip"
      className="relative shrink-0 overflow-x-auto border-b border-border bg-neutral-800 px-6 py-3 shadow-inner dark:bg-neutral-700"
    >
      <div
        aria-hidden="true"
        data-testid="roll-strip-perforations-top"
        className="pointer-events-none absolute inset-x-0 top-1 h-1.5 opacity-75"
        style={filmPerforationStyle}
      />
      <div
        aria-hidden="true"
        data-testid="roll-strip-perforations-bottom"
        className="pointer-events-none absolute inset-x-0 bottom-1 h-1.5 opacity-75"
        style={filmPerforationStyle}
      />
      <div className="relative flex items-stretch gap-2 py-2" data-testid="roll-strip-frames">
        {items.map((item) => {
          const { roll, index, shots } = item
          const name = displayName(roll, index)
          const totalSec = rollTotalSec(shots)
          const budgetSec = rollBudgetSec(roll)
          const overBudget = totalSec > budgetSec
          const active = roll.id === activeRollId
          return (
            <div
              key={roll.id}
              data-testid={`roll-card-${roll.id}`}
              data-film-frame="horizontal"
              aria-current={active ? 'true' : undefined}
              onClick={() => onSelect(roll.id)}
              className={cn(
                'flex w-44 shrink-0 cursor-pointer flex-col gap-1 rounded-sm bg-card px-3 py-2 ring-1 transition-[opacity,box-shadow] duration-150',
                active
                  ? 'ring-2 ring-outline-active shadow-sm'
                  : 'opacity-70 ring-white/15 hover:opacity-100 hover:ring-white/30',
              )}
            >
              <div className="flex items-center gap-1.5">
                <Film className="size-3.5 shrink-0 text-muted-foreground" />
                {editingId === roll.id ? (
                  <Input
                    autoFocus
                    aria-label={t('production.roll.nameInput')}
                    className="h-6 min-w-0 flex-1 px-1.5 text-xs"
                    defaultValue={roll.name ?? name}
                    data-testid={`roll-name-input-${roll.id}`}
                    {...NO_SUGGESTIONS}
                    onBlur={(event) => commitName(item, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitName(item, event.currentTarget.value)
                      if (event.key === 'Escape') setEditingId(null)
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate rounded px-1 text-left text-xs font-medium"
                    title={t('production.roll.selectHint')}
                    data-testid={`roll-select-${roll.id}`}
                    onClick={() => onSelect(roll.id)}
                  >
                    {name}
                  </button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('production.roll.menu', { name })}
                        data-testid={`roll-menu-${roll.id}`}
                        onClick={(event) => event.stopPropagation()}
                      />
                    }
                  >
                    <Ellipsis />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                    <DropdownMenuItem
                      data-testid={`roll-shoot-settings-${roll.id}`}
                      onClick={() => setShootSettingsId(roll.id)}
                    >
                      <Settings2 data-icon="inline-start" />
                      {t('production.roll.shootSettings')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid={`roll-rename-${roll.id}`}
                      onClick={() => {
                        // 等菜单完成关闭与焦点归还后再挂载输入框,避免 autoFocus 随即被 blur 提交。
                        setTimeout(() => setEditingId(roll.id), 0)
                      }}
                    >
                      <Pencil data-icon="inline-start" />
                      {t('production.roll.rename')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid={`roll-delete-${roll.id}`}
                      onClick={() => remove(item)}
                    >
                      <Trash2 data-icon="inline-start" />
                      {t('production.roll.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <button
                type="button"
                className="text-left"
                data-testid={`roll-duration-${roll.id}`}
                onClick={() => onSelect(roll.id)}
              >
                <span
                  className={cn(
                    'text-[11px]',
                    overBudget ? 'font-medium text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {shots.length === 0
                    ? t('production.roll.emptyBadge')
                    : t('production.roll.durationBadge', { total: totalSec, budget: budgetSec }) +
                      (overBudget ? t('production.roll.overSuffix') : '')}
                </span>
              </button>
            </div>
          )
        })}
        <button
          type="button"
          data-testid="production-add-roll"
          data-film-frame="horizontal"
          className="flex w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-sm border border-dashed border-white/25 px-3 py-2 text-xs text-white/65 hover:bg-white/10 hover:text-white"
          onClick={onAdd}
        >
          <Plus className="size-4" />
          {t('production.roll.add')}
        </button>
      </div>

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
              provider={provider}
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
    </div>
  )
}
