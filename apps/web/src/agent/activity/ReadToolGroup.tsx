import { useState } from 'react'
import { CaretDown as ChevronDown, FileText, CircleNotch as Loader2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { readSubjectKey, summarizeTool, toolHasFailed, toolLabelKey, toolNameOf, type ToolPart } from '../tool-presentation.js'
import { ToolChipLine } from './ToolChipRow.js'

export function ReadToolRow({ part }: { part: ToolPart }) {
  const { t } = useTranslation()
  const name = toolNameOf(part)
  const labelKey = toolLabelKey(name)
  const summary = part.state === 'output-available' ? summarizeTool(part) : null
  const failed = toolHasFailed(part)
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const summaryText = summary ? t(summary.key, summary.params ?? {}) : undefined
  const chip = running ? t('agent.toolRunning') : failed ? (part.errorText ?? summaryText) : summaryText
  return (
    <ToolChipLine
      icon={running ? <Loader2 className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />}
      label={labelKey ? t(labelKey) : name}
      chip={chip}
      failed={failed}
    />
  )
}

/**
 * Adjacent read-only tool calls collapsed into one row. Collapsed by default,
 * including while running. A group containing failures starts expanded once;
 * after the user toggles it, streaming updates never override that choice.
 */
export function ReadToolGroup({ parts }: { parts: ToolPart[] }) {
  const { t, i18n } = useTranslation()
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)

  const running = parts.some((part) => part.state === 'input-streaming' || part.state === 'input-available')
  const failures = parts.filter(toolHasFailed).length
  const expanded = userExpanded ?? failures > 0
  const subjects = [...new Set(parts.map(readSubjectKey))]
  const heading = subjects.length && subjects.every((subject) => subject !== undefined)
    ? t('agent.readGroup.review', { subjects: new Intl.ListFormat(i18n.language).format(subjects.map((key) => t(key))) })
    : running ? t('agent.readGroup.running') : t('agent.readGroup.summary', { count: parts.length })

  return (
    <div className="my-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setUserExpanded(!expanded)}
        className="-mx-1.5 flex w-fit max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] transition-colors duration-100 hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ChevronDown className={cn('size-3 shrink-0 transition-transform duration-200', !expanded && '-rotate-90')} />
        {running && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
        <span className="min-w-0 truncate" title={heading}>{heading}</span>
        {failures > 0 && (
          <span className="shrink-0 text-destructive">· {t('agent.readGroup.failed', { count: failures })}</span>
        )}
      </button>

      {expanded && failures > 0 && (
        <p className="mt-1 pl-5 text-[11px] text-destructive">
          {t('agent.readGroup.calls', { count: parts.length })} · {t('agent.readGroup.failed', { count: failures })}
        </p>
      )}

      {expanded && (
        <div className="mt-1 flex flex-col gap-0.5">
          {parts.map((part) => <ReadToolRow key={part.toolCallId} part={part} />)}
        </div>
      )}
    </div>
  )
}
