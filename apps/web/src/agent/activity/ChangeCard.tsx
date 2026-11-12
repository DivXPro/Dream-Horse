import { useState } from 'react'
import { Eye, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import type { HistoryBatchSummary } from '../history/api.js'

/** 批次来源的显示文案;摘要有指令时用指令,否则用来源。 */
const SOURCE_KEY: Record<HistoryBatchSummary['source'], string> = {
  manual: 'script.history.source.manual',
  agent: 'script.history.source.agent',
  'quick-action': 'script.history.source.quickAction',
  revert: 'script.history.source.revert',
}

/**
 * One change batch in the agent feed: a single summary line (`N 个块 · 指令 · 时间`)
 * plus the two actions. The diff itself never renders here — "在剧本中查看"
 * hands the batch to the script editor's read-only diff mode, which is the only
 * place a change is shown in context.
 */
export function ChangeCard({
  batch,
  onShowInScript,
  onRevert,
  reverting = false,
  revertDisabled = false,
}: {
  batch: HistoryBatchSummary
  onShowInScript: () => void
  /**
   * Runs the revert and resolves `true` only when it actually wrote back. A
   * failed revert must leave the card actionable — locking it would strand the
   * user with an untouched document and a memory-only strip.
   */
  onRevert: () => boolean | Promise<boolean>
  /** The revert run for this batch is in flight. */
  reverting?: boolean
  /**
   * Reverting is impossible for this batch: it is itself a revert, or the caller
   * has no recorder to record the revert with.
   */
  revertDisabled?: boolean
}) {
  const { t, i18n } = useTranslation()
  // 回退成功后就地锁定,避免同一张卡重复回退(回退本身是新批次,不会被复用)。
  // 失败(解析出 false)不锁,按钮保持可点。
  const [reverted, setReverted] = useState(batch.source === 'revert')
  const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(
    batch.startedAt,
  )
  const label = batch.instruction ?? t(SOURCE_KEY[batch.source])
  const revertLabel = reverted
    ? t('agent.change.reverted')
    : reverting
      ? t('agent.change.revertRunning')
      : t('agent.change.revert')

  return (
    <div
      data-testid="dl-change-card"
      className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-1 text-xs"
    >
      <span
        data-testid="dl-change-summary"
        className={cn('truncate text-muted-foreground', reverting && 'opacity-60')}
      >
        {t('agent.change.summary', { count: batch.blockCount, label, time })}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          data-testid="dl-change-show"
          size="sm"
          variant="ghost"
          onClick={onShowInScript}
        >
          <Eye className="size-3.5" />
          {t('agent.change.showInScript')}
        </Button>
        <Button
          type="button"
          data-testid="dl-change-revert"
          size="sm"
          variant="ghost"
          disabled={reverting || reverted || revertDisabled}
          onClick={() => {
            void Promise.resolve(onRevert()).then((ok) => {
              if (ok) setReverted(true)
            })
          }}
        >
          <Undo2 className="size-3.5" />
          {revertLabel}
        </Button>
      </span>
    </div>
  )
}
