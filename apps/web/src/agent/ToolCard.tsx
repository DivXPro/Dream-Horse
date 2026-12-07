import { CircleNotch as Loader2, Wrench } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { summarizeTool, toolLabelKey, toolNameOf } from './tool-presentation.js'
import type { ToolPart } from './tool-presentation.js'
import { ToolChipLine, ToolChipRow } from './activity/ToolChipRow.js'

export type { ToolPart } from './tool-presentation.js'

export function ToolCard({ part }: { part: ToolPart }) {
  const { t } = useTranslation()
  const name = toolNameOf(part)
  const labelKey = toolLabelKey(name, part.input)
  const label = labelKey ? t(labelKey) : name
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const failed = part.state === 'output-error'
  const summary = part.state === 'output-available' ? summarizeTool(part) : null
  const summaryText = summary ? (summary.params ? t(summary.key, summary.params) : t(summary.key)) : null
  const chip = running ? t('agent.toolRunning') : failed ? t('common.error') : summaryText
  const icon = running
    ? <Loader2 className="size-3.5 animate-spin" />
    : <Wrench className="size-3.5" />

  return failed
    ? <ToolChipRow icon={icon} label={label} chip={chip} failed initiallyExpanded details={<span className="break-words">{part.errorText}</span>} />
    : <ToolChipLine icon={icon} label={label} chip={chip} />
}
