import { useId, useMemo, useState } from 'react'
import {
  Globe as Earth,
  FilmScript,
  FilmSlate,
  FilmStrip,
  Park,
  MaskHappy,
  Package,
  VideoCamera,
} from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { resourceRefKey } from '@dreamloom/script-core'
import type { DramaResourceRef, DramaResourceRefPart, DramaResourceTarget } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { useDramaResources } from './useDramaResources.js'
import type { ResolvedDramaResource } from './resource-resolution.js'

const KIND_ICONS: Record<DramaResourceRef['kind'], Icon> = {
  drama: FilmSlate,
  episode: FilmScript,
  scene: FilmScript,
  storyboard: FilmSlate,
  shot: VideoCamera,
  'production-shot': VideoCamera,
  'production-roll': FilmStrip,
  'stage-object': Package,
  character: MaskHappy,
  prop: Package,
  set: Park,
  'worldbuilding-setting': Earth,
}

export type DramaResourceTagProps = {
  resolved: ResolvedDramaResource
  onNavigate: (target: DramaResourceTarget) => void
}

/**
 * One compact resource chip. Ready resources are buttons that navigate;
 * missing/loading/invalid resources stay inert and show their fallback label
 * with an accessible unavailable/loading hint.
 */
export function DramaResourceTag({ resolved, onNavigate }: DramaResourceTagProps) {
  const { t } = useTranslation()
  const KindIcon = KIND_ICONS[resolved.ref.kind]
  const title =
    resolved.status === 'ready'
      ? resolved.breadcrumbs.join(' · ') || resolved.label
      : resolved.status === 'loading'
        ? t('agent.resources.loading')
        : t('agent.resources.unavailable')

  const content = (
    <>
      <KindIcon className="size-3 shrink-0 opacity-70" />
      <span className="min-w-0 truncate">{resolved.label}</span>
    </>
  )

  const chipClassName = cn(
    'inline-flex h-5 max-w-40 min-w-0 items-center gap-1 rounded px-1 align-[-0.2em] text-[11px] leading-none',
    resolved.status === 'ready'
      ? 'bg-muted/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
      : 'bg-muted/55 text-muted-foreground opacity-60',
  )

  if (resolved.status !== 'ready') {
    return (
      <div
        data-testid="dl-resource-tag"
        data-status={resolved.status}
        title={title}
        className={chipClassName}
      >
        {content}
        <span className="sr-only">{title}</span>
      </div>
    )
  }

  return (
    <button
      type="button"
      data-testid="dl-resource-tag"
      data-status="ready"
      title={title}
      onClick={() => onNavigate(resolved.target)}
      className={cn(
        chipClassName,
        'cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-current/40',
      )}
    >
      {content}
    </button>
  )
}

export type DramaResourceTagGroupProps = {
  messageId: string
  parts: readonly DramaResourceRefPart[]
  onNavigate: (target: DramaResourceTarget) => void
}

/**
 * One already-grouped set of resource refs (same `groupId + role`). Preserves
 * first-occurrence order, dedupes by `resourceRefKey`, and folds beyond three
 * chips with a keyboard-operable `+N` control. Folding is presentation only.
 */
export function DramaResourceTagGroup({ messageId, parts, onNavigate }: DramaResourceTagGroupProps) {
  const { t } = useTranslation()

  const deduped = useMemo(() => {
    const seen = new Set<string>()
    const result: DramaResourceRefPart[] = []
    for (const part of parts) {
      const key = resourceRefKey(part.data.ref)
      if (!seen.has(key)) {
        seen.add(key)
        result.push(part)
      }
    }
    return result
  }, [parts])

  const resolvedByKey = useDramaResources(deduped)
  const [expanded, setExpanded] = useState(false)
  const listId = useId()

  const first = deduped[0]
  if (!first) return null

  const groupId = first.data.groupId
  const role = first.data.role
  const visibleCount = deduped.length <= 3 || expanded ? deduped.length : 3
  const visible = deduped.slice(0, visibleCount)
  const hiddenCount = deduped.length - 3
  const groupKey = `${messageId}:${groupId}:${role}`

  return (
    <span id={listId} className="inline-flex max-w-full flex-wrap items-center gap-1" data-group-key={groupKey}>
      {visible.map((part) => {
        const key = `${part.data.groupId}:${part.data.role}:${resourceRefKey(part.data.ref)}`
        const resolved = resolvedByKey.get(key)!
        return <DramaResourceTag key={key} resolved={resolved} onNavigate={onNavigate} />
      })}
      {deduped.length > 3 &&
        (expanded ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded(false)}
            className="inline-flex h-5 cursor-pointer items-center rounded px-1 align-[-0.2em] text-[11px] text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-current/40"
          >
            {t('agent.resources.collapse')}
          </button>
        ) : (
          <button
            type="button"
            aria-label={t('agent.resources.expandMore', { count: hiddenCount })}
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded(true)}
            className="inline-flex h-5 cursor-pointer items-center rounded px-1 align-[-0.2em] text-[11px] text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-current/40"
          >
            {t('agent.resources.expandMoreShort', { count: hiddenCount })}
          </button>
        ))}
    </span>
  )
}
