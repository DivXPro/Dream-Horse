import { Loader2, Wrench } from 'lucide-react'
import { IconSwap } from '@/components/ui/icon-swap'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { summarizeTool, toolLabelKey, toolNameOf } from './tool-presentation.js'
import type { ToolPart } from './tool-presentation.js'

export type { ToolPart } from './tool-presentation.js'

export function ToolCard({ part }: { part: ToolPart }) {
  const { t } = useTranslation()
  const name = toolNameOf(part)
  const labelKey = toolLabelKey(name)
  const label = labelKey ? t(labelKey) : name
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const failed = part.state === 'output-error'
  const summary = part.state === 'output-available' ? summarizeTool(part) : null
  return (
    <div
      className={cn(
        'my-1 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
        failed ? 'border-destructive/50 bg-destructive/10 text-destructive' : 'border-border bg-muted/50 text-muted-foreground',
      )}
    >
      <IconSwap
        state={running ? 'a' : 'b'}
        iconA={<Loader2 className="mt-0.5 size-3.5 animate-spin" />}
        iconB={<Wrench className="mt-0.5 size-3.5" />}
      />
      <div className="min-w-0">
        <span className="font-medium text-foreground">{label}</span>
        {running && <span className="ml-2">{t('agent.toolRunning')}</span>}
        {summary && (
          <div className="mt-0.5 break-words">
            {summary.params ? t(summary.key, summary.params) : t(summary.key)}
          </div>
        )}
        {failed && <div className="mt-0.5 break-words">{part.errorText}</div>}
      </div>
    </div>
  )
}
