import { useState } from 'react'
import type { ReactNode } from 'react'
import { CaretDown } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import type { HistoryBatchSummary } from '../history/api.js'

export function ChangeCardGroup({
  batches,
  renderCard,
}: {
  batches: readonly HistoryBatchSummary[]
  renderCard: (batch: HistoryBatchSummary) => ReactNode
}) {
  const { t } = useTranslation()
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)
  const expanded = userExpanded ?? false
  return (
    <div className="rounded-xl border border-border/80 bg-card p-3.5 text-sm shadow-[0_1px_2px_oklch(0_0_0/0.04),0_8px_24px_-20px_oklch(0_0_0/0.35)]">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setUserExpanded(!expanded)}
        className="flex items-center gap-2 text-left font-medium text-foreground"
      >
        <CaretDown className={cn('size-3.5 shrink-0 transition-transform duration-200', !expanded && '-rotate-90')} />
        {t('agent.change.groupSummary', { count: batches.length })}
      </button>
      {expanded && (
        <div data-testid="dl-change-group-cards" className="mt-2 space-y-1.5">
          {batches.map((batch) => <div key={batch.id}>{renderCard(batch)}</div>)}
        </div>
      )}
    </div>
  )
}
