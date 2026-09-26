import { useState } from 'react'
import { AlertTriangle, Check, Film, Trash2 } from 'lucide-react'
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

export type SceneRailItem = {
  sceneId: string
  title: string
  /** 制片分镜数。 */
  shotCount: number
  /** 开拍前置检查未满足项数(>0 显示 ⚠)。 */
  issues: number
  /** 已有成片。 */
  filmed: boolean
}

/**
 * 顶部场次 tabs(参考 Laper,从左侧导航栏移到顶部横排):每场次一个 tab,
 * 点击切换当前画布;显示分镜数与就绪状态,悬停提供「从制片中移除」
 * (软删除,可在顶部「已移除」恢复)。
 */
export function SceneRail({
  items,
  activeSceneId,
  onSelect,
  onRemove,
}: {
  items: SceneRailItem[]
  activeSceneId: string | null
  onSelect(sceneId: string): void
  onRemove(sceneId: string): void
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const confirmItem = items.find((item) => item.sceneId === confirmId) ?? null

  return (
    <nav
      aria-label="场次导航"
      data-testid="scene-rail"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-6 py-1.5"
    >
      {items.map((item, index) => {
        const active = item.sceneId === activeSceneId
        return (
          <div
            key={item.sceneId}
            className={cn(
              'group flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs',
              active ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50',
            )}
          >
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5 text-left"
              aria-current={active ? 'true' : undefined}
              data-testid={`scene-rail-item-${item.sceneId}`}
              onClick={() => onSelect(item.sceneId)}
            >
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="max-w-40 truncate font-medium" title={item.title}>
                {item.title}
              </span>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {item.shotCount > 0 ? `${item.shotCount}镜` : ''}
              </span>
              {item.filmed ? (
                <Film className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : item.issues > 0 ? (
                <AlertTriangle className="size-3 shrink-0 text-amber-500" />
              ) : (
                <Check className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              )}
            </button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`从制片中移除「${item.title}」`}
              data-testid={`scene-rail-remove-${item.sceneId}`}
              className="opacity-0 group-hover:opacity-100"
              onClick={() => setConfirmId(item.sceneId)}
            >
              <Trash2 />
            </Button>
          </div>
        )
      })}

      <AlertDialog open={confirmItem !== null} onOpenChange={(open) => !open && setConfirmId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>从制片中移除</AlertDialogTitle>
            <AlertDialogDescription>
              把「{confirmItem?.title}」从制片中移除?剧本正文与已生成的素材都会保留,
              之后可在顶部「已移除」列表恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmId(null)}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirmItem) {
                  onRemove(confirmItem.sceneId)
                  toast.success(`已移除「${confirmItem.title}」,可在顶部「已移除」恢复`)
                }
                setConfirmId(null)
              }}
            >
              确认移除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </nav>
  )
}
