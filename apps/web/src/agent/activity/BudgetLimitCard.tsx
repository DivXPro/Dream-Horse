import { ArrowClockwise, Gauge } from '@phosphor-icons/react'
import type { AgentBudget } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n/index.js'
import { Button } from '@/components/ui/button'

export function BudgetLimitCard({
  budget,
  canContinue,
  onContinue,
}: {
  budget: AgentBudget
  canContinue: boolean
  onContinue?: () => void
}) {
  const { t } = useTranslation()

  return (
    <section
      data-testid="agent-budget-limit"
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs"
    >
      <div className="flex items-center gap-2">
        <Gauge aria-hidden className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <p className="font-medium text-foreground">{t('agent.budget.title')}</p>
      </div>
      <p className="text-muted-foreground">
        {t('agent.budget.description', { used: budget.usedSteps, max: budget.maxSteps })}
      </p>
      {canContinue && onContinue && (
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={onContinue}>
          <ArrowClockwise aria-hidden className="size-3.5" />
          {t('agent.budget.continue')}
        </Button>
      )}
    </section>
  )
}
