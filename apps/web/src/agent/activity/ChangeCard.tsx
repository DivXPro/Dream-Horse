import { LoaderCircle, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import type { HistoryBatchSummary } from '../history/api.js'

/** 批次来源的显示文案;摘要有指令时用指令,否则用来源。 */
const SOURCE_KEY: Record<HistoryBatchSummary['source'], string> = {
  manual: 'script.history.source.manual',
  agent: 'script.history.source.agent',
  'quick-action': 'script.history.source.quickAction',
  revert: 'script.history.source.revert',
}

/**
 * One change batch in the agent feed, following Notion's compact change card:
 * a title, a quiet metadata line, then one text action and one icon-only undo.
 * The diff itself never renders here — "显示变更" hands the batch to the script
 * editor's read-only diff mode, which is the only place a change is shown in
 * context.
 */
export function ChangeCard({
  batch,
  onShowInScript,
  onHideInScript,
  onRevert,
  showing = false,
  showDisabled = false,
  reverted = false,
  reverting = false,
  revertDisabled = false,
}: {
  batch: HistoryBatchSummary
  onShowInScript: () => void
  onHideInScript: () => void
  /**
   * Runs the revert and resolves `true` only when it actually wrote back. A
   * failed revert must leave the card actionable — locking it would strand the
   * user with an untouched document and a memory-only strip.
   */
  onRevert: () => boolean | Promise<boolean>
  /** This batch's diff is currently visible in the script editor. */
  showing?: boolean
  /** The change can no longer be opened, e.g. because it was reverted. */
  showDisabled?: boolean
  /** A later revert batch already points back at this change. */
  reverted?: boolean
  /** The revert run for this batch is in flight. */
  reverting?: boolean
  /**
   * Reverting is impossible for this batch: it is itself a revert, or the caller
   * has no recorder to record the revert with.
   */
  revertDisabled?: boolean
}) {
  const { t, i18n } = useTranslation()
  const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(
    batch.startedAt,
  )
  const label = batch.instruction ?? t(SOURCE_KEY[batch.source])
  const title = t(batch.source === 'revert' ? 'agent.change.revertTitle' : 'agent.change.title')
  const revertLabel = reverted
    ? t('agent.change.reverted')
    : reverting
      ? t('agent.change.revertRunning')
      : t('agent.change.revert')

  return (
    <div
      data-testid="dl-change-card"
      className="rounded-xl border border-border/80 bg-card p-3.5 text-sm shadow-[0_1px_2px_oklch(0_0_0/0.04),0_8px_24px_-20px_oklch(0_0_0/0.35)]"
    >
      <p className="font-medium text-foreground">{title}</p>
      <p
        data-testid="dl-change-summary"
        className="mt-1 truncate text-xs text-muted-foreground"
      >
        {t('agent.change.summary', { count: batch.blockCount, label, time })}
      </p>
      <div className="mt-3 flex items-center gap-2">
        <Button
          type="button"
          data-testid="dl-change-show"
          size="sm"
          variant="secondary"
          className="h-8 px-3"
          aria-pressed={showing}
          disabled={showDisabled}
          onClick={showing ? onHideInScript : onShowInScript}
        >
          {showing ? t('agent.change.hideChanges') : t('agent.change.showChanges')}
        </Button>
        <Button
          type="button"
          data-testid="dl-change-revert"
          size="icon-sm"
          variant="ghost"
          aria-label={revertLabel}
          title={revertLabel}
          disabled={reverting || reverted || revertDisabled}
          onClick={() => {
            void onRevert()
          }}
        >
          {reverting ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Undo2 className="size-3.5" />
          )}
        </Button>
      </div>
    </div>
  )
}
