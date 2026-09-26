import { useState } from 'react'
import { Ellipsis, Film, Pencil, Plus, Trash2 } from 'lucide-react'
import type { ProductionRoll, ProductionShot, WorkspaceSession } from '@dreamloom/script-core'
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
import { rollBudgetSec, rollDisplayName, rollTotalSec } from './flow-model.js'

export type RollStripItem = {
  roll: ProductionRoll
  /** 场内顺序(1 起),用于默认名「胶卷 N」。 */
  index: number
  /** 卷内分镜(时长 badge 与删除确认计数)。 */
  shots: ProductionShot[]
}

/**
 * 胶卷卡条(参考 Laper,横排在场次 tabs 之下):每卷一卡 = 名称(点击改名)
 * + Σ时长/15s badge(超标红)+ 菜单(重命名/删除);点击卡片选中该卷,画布
 * 只画选中的这一卷。末尾「+ 添加胶卷」卡手动追加。空卷一键删,非空卷
 * 二次确认后连分镜一起删。
 */
export function RollStrip({
  items,
  activeRollId,
  session,
  onSelect,
  onAdd,
}: {
  items: RollStripItem[]
  activeRollId: string | null
  session: WorkspaceSession
  onSelect(rollId: string): void
  onAdd(): void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const confirmItem = items.find((item) => item.roll.id === confirmId) ?? null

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

  const remove = (item: RollStripItem) => {
    if (item.shots.length > 0) {
      setConfirmId(item.roll.id)
      return
    }
    session.deleteProductionRoll(item.roll.id)
    toast.success(`已删除${rollDisplayName(item.roll, item.index)}`)
  }

  const confirmRemove = () => {
    if (!confirmItem) return
    session.deleteProductionRoll(confirmItem.roll.id)
    toast.success(
      `已删除${rollDisplayName(confirmItem.roll, confirmItem.index)}及其 ${confirmItem.shots.length} 个分镜`,
    )
    setConfirmId(null)
  }

  return (
    <div
      aria-label="胶卷卡条"
      data-testid="roll-strip"
      className="flex items-stretch gap-2 overflow-x-auto border-b border-border px-6 py-2"
    >
      {items.map((item) => {
        const { roll, index, shots } = item
        const name = rollDisplayName(roll, index)
        const totalSec = rollTotalSec(shots)
        const budgetSec = rollBudgetSec(roll)
        const overBudget = totalSec > budgetSec
        const active = roll.id === activeRollId
        return (
          <div
            key={roll.id}
            data-testid={`roll-card-${roll.id}`}
            aria-current={active ? 'true' : undefined}
            className={cn(
              'flex w-52 shrink-0 flex-col gap-1 rounded-xl bg-card px-3 py-2 ring-1 transition-shadow',
              active
                ? 'ring-2 ring-primary shadow-sm'
                : 'ring-foreground/10 hover:ring-foreground/20',
            )}
          >
            <div className="flex items-center gap-1.5">
              <Film className="size-3.5 shrink-0 text-muted-foreground" />
              {editingId === roll.id ? (
                <Input
                  autoFocus
                  aria-label="胶卷名称"
                  className="h-6 min-w-0 flex-1 px-1.5 text-xs"
                  defaultValue={roll.name ?? name}
                  data-testid={`roll-name-input-${roll.id}`}
                  onBlur={(event) => commitName(item, event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitName(item, event.currentTarget.value)
                    if (event.key === 'Escape') setEditingId(null)
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate rounded px-1 text-left text-xs font-medium hover:bg-muted/60"
                  title="选中此卷;点击名称右侧菜单可改名"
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
                      aria-label={`${name} 菜单`}
                      data-testid={`roll-menu-${roll.id}`}
                    />
                  }
                >
                  <Ellipsis />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    data-testid={`roll-rename-${roll.id}`}
                    onClick={() => setEditingId(roll.id)}
                  >
                    <Pencil data-icon="inline-start" />
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    data-testid={`roll-delete-${roll.id}`}
                    onClick={() => remove(item)}
                  >
                    <Trash2 data-icon="inline-start" />
                    删除胶卷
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
                  ? '空卷 · 还没有分镜'
                  : `Σ ${totalSec}s / ${budgetSec}s${overBudget ? ' · 超出上限' : ''}`}
              </span>
            </button>
          </div>
        )
      })}
      <button
        type="button"
        data-testid="production-add-roll"
        className="flex w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground hover:bg-muted/40 hover:text-foreground"
        onClick={onAdd}
      >
        <Plus className="size-4" />
        添加胶卷
      </button>

      <AlertDialog open={confirmItem !== null} onOpenChange={(open) => !open && setConfirmId(null)}>
        <AlertDialogContent data-testid={confirmItem ? `roll-confirm-${confirmItem.roll.id}` : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除{confirmItem ? rollDisplayName(confirmItem.roll, confirmItem.index) : ''}及其{' '}
              {confirmItem?.shots.length} 个分镜?
            </AlertDialogTitle>
            <AlertDialogDescription>
              整卷分镜会一并删除,且不可撤销;已生成的视频版本保留在服务端任务里。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid={confirmItem ? `roll-confirm-delete-${confirmItem.roll.id}` : undefined}
              onClick={confirmRemove}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
