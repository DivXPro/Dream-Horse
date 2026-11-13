import { CircleNotch as LoaderCircle, ArrowUUpLeft as Undo2 } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import type { HistoryBatchSummary } from '../history/api.js'

/**
 * One change batch in the agent feed, following Notion's compact change card:
 * a title, then one text action and one icon-only undo. Batch metadata stays
 * out of the feed; the diff itself never renders here either — "显示变更"
 * hands the batch to the script editor's read-only diff mode, which is the only
 * place a change is shown in context.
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
  const { t } = useTranslation()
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
