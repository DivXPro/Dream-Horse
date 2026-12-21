import { FilmSlate as Clapperboard, PencilLine, Sparkle as Sparkles, Trash as Trash2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { describeToolChange, toolLabelKey, toolNameOf, type ToolPart } from '../tool-presentation.js'
import { ToolChipLine, ToolChipRow } from './ToolChipRow.js'

/**
 * One business change per write tool, shaped like a Tool Chips row. The result
 * or target stays visible in the trailing chip; details open on demand.
 */
export function ResourceChangeCard({ part }: { part: ToolPart }) {
  const { t } = useTranslation()
  const change = describeToolChange(part)
  const name = toolNameOf(part)
  const labelKey = toolLabelKey(name, part.input)
  const resource = change.resourceKey ? t(change.resourceKey) : ''
  const action = t(change.actionKey, { resource, ...change.actionParams })
  const failed = change.failed
  const chip = change.target ? t(change.target.key, change.target.params ?? {}) : action
  const hasDetails = change.target !== undefined || change.details.length > 0 || (failed && Boolean(part.errorText))

  const icon = name.startsWith('delete_')
    ? <Trash2 className="size-3.5" />
    : name.startsWith('generate_') || name === 'create_video_job'
      ? <Sparkles className="size-3.5" />
      : name.includes('storyboard') || name.includes('production')
        ? <Clapperboard className="size-3.5" />
        : <PencilLine className="size-3.5" />

  const label = labelKey ? t(labelKey) : action

  if (!hasDetails) {
    return <ToolChipLine icon={icon} label={label} chip={chip} failed={failed} />
  }

  return (
    <ToolChipRow
      icon={icon}
      label={label}
      chip={chip}
      failed={failed}
      initiallyExpanded={failed}
      details={
        <>
          {change.target && <span className="break-words">{action}</span>}
          {change.details.map((detail, index) => (
            <span key={`${detail.key}:${index}`} className="break-words">
              {t(detail.key, detail.params ?? {})}
            </span>
          ))}
          {failed && part.errorText && <span className="break-words">{part.errorText}</span>}
        </>
      }
    />
  )
}
