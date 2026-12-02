import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, ArrowUUpLeft, ArrowsClockwise } from '@phosphor-icons/react'
import { displayBlockText, renderTransitionText } from '@dreamloom/script-core'
import type { EntityDictionary, ScreenplayIssue, ScreenplayLine, ScriptBlockLocation, ScriptNode } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTranslation } from '../i18n/index.js'
import type { useScriptPlaytest } from '../views/useScriptPlaytest.js'

function locationKey({ episodeId, blockId }: ScriptBlockLocation) {
  return JSON.stringify([episodeId, blockId])
}

function transcriptRows(lines: readonly ScreenplayLine[]) {
  const occurrences = new Map<string, number>()
  return lines.map((line) => {
    const location = locationKey(line.source)
    const occurrence = (occurrences.get(location) ?? 0) + 1
    occurrences.set(location, occurrence)
    return { line, location, key: `${location}:${occurrence}` }
  })
}

function textForBlock(block: ScriptNode, dictionary: EntityDictionary, omittedText: string) {
  if (block.type === 'transition' && block.kind) return renderTransitionText(block.kind)
  if (block.type === 'sceneHeading' && block.omitted) return omittedText
  const text = displayBlockText(block, dictionary)
  if (block.type !== 'sceneHeading' || text.trim()) return text
  return [block.setId && dictionary.getSet(block.setId)?.name, block.timeOfDay].filter(Boolean).join(' · ')
}

function SourceAction({ source, onLocate, children }: {
  source: ScriptBlockLocation | undefined
  onLocate: (source: ScriptBlockLocation) => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  if (!source?.blockId) return <div className="px-2 py-1">{children}</div>
  return (
    <Button
      type="button"
      variant="ghost"
      title={t('script.playtest.source')}
      className="h-auto w-full items-start justify-between gap-2 whitespace-pre-wrap px-2 py-1 text-left text-inherit [font-weight:inherit] [overflow-wrap:anywhere]"
      onClick={() => onLocate(source)}
    >
      <span className="min-w-0">{children}</span>
      <ArrowUpRight aria-hidden className="mt-0.5 size-3 text-muted-foreground" />
    </Button>
  )
}

export function ScriptPlaytestPanel({ playtest, dictionary, omittedText, visible, groupRequest, onLocate }: {
  playtest: ReturnType<typeof useScriptPlaytest>
  dictionary: EntityDictionary
  omittedText: string
  visible: boolean
  groupRequest: ScriptBlockLocation | null
  onLocate: (source: ScriptBlockLocation) => void
}) {
  const { t } = useTranslation()
  const { state, choose, back, restart } = playtest
  const pending = !state || state.pending
  const fatal = state?.compilation.ok === false
  const locked = pending || fatal
  const playback = state?.playback
  const stop = playback?.stop
  const availableSource = (source: ScriptBlockLocation | undefined) => {
    const liveSources = state?.currentSources
    if (!source || (liveSources && !liveSources.get(source.episodeId)?.get(source.blockId))) return undefined
    return source
  }
  const rows = transcriptRows(playback?.lines ?? [])
  const groupKey = groupRequest && locationKey(groupRequest)
  let groupIndex = -1
  if (groupKey) {
    rows.forEach(({ line, location }, index) => {
      if (line.kind === 'group' && location === groupKey) groupIndex = index
    })
  }
  const issues = new Map<string, ScreenplayIssue>()
  for (const issue of [...(state?.compilation.issues ?? []), ...(!fatal && stop?.issue ? [stop.issue] : [])]) {
    issues.set(JSON.stringify([issue.code, issue.source && locationKey(issue.source)]), issue)
  }

  const scroller = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLOListElement>(null)
  const tail = useRef<HTMLDivElement>(null)
  const shownGroup = useRef<ScriptBlockLocation | null>(null)
  const [scrollIntent, setScrollIntent] = useState<{ afterChoice: number | null } | null>(null)

  useLayoutEffect(() => {
    if (!visible || !state || !groupRequest || shownGroup.current === groupRequest) return
    shownGroup.current = groupRequest
    const viewport = scroller.current
    const row = transcript.current?.children.item(groupIndex)
    if (viewport && row) {
      viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 8
    }
  }, [visible, state, groupRequest, groupIndex])

  useLayoutEffect(() => {
    if (!scrollIntent || !scroller.current) return
    const viewport = scroller.current
    const { afterChoice } = scrollIntent
    if (afterChoice === null) {
      viewport.scrollTop = viewport.scrollHeight
    } else {
      const row = transcript.current?.children.item(afterChoice) ?? tail.current
      if (row instanceof HTMLElement) {
        viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 8
        row.focus({ preventScroll: true })
      }
    }
    setScrollIntent(null)
  }, [scrollIntent])

  const choiceStop = stop?.kind === 'choice' ? stop : undefined
  const status = pending
    ? t('script.playtest.pending')
    : groupRequest && groupIndex < 0
      ? t('script.playtest.notReached')
      : ''
  const empty = rows.length === 0 && !stop?.issue

  return (
    <section aria-label={t('script.playtest.title')} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-4 pb-3">
        <Button type="button" variant="ghost" size="sm" disabled={locked || !playback?.consumed}
          focusableWhenDisabled className="aria-disabled:opacity-50"
          onClick={() => { back(); setScrollIntent({ afterChoice: null }) }}>
          <ArrowUUpLeft aria-hidden />
          {t('script.playtest.back')}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={locked}
          focusableWhenDisabled className="aria-disabled:opacity-50"
          onClick={() => { restart(); setScrollIntent({ afterChoice: null }) }}>
          <ArrowsClockwise aria-hidden />
          {t('script.playtest.restart')}
        </Button>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto overscroll-contain px-4 py-3">
        <ol ref={transcript} aria-label={t('script.playtest.transcript')} className="space-y-1 text-sm leading-relaxed">
          {rows.map(({ line, key }, index) => {
            const text = line.kind === 'text' ? textForBlock(line.block, dictionary, omittedText)
              : line.kind === 'group' ? line.text.trim() || t('script.playtest.prompt')
                : line.kind === 'end' ? line.text.trim() || t('script.playtest.end')
                  : line.text.trim() || t('script.playtest.unnamedChoice')
            const label = line.kind === 'choice' ? t(line.automatic ? 'script.playtest.automatic' : 'script.playtest.picked') : null
            return (
              <li key={key} tabIndex={-1} className={cn(
                'rounded-md focus-visible:outline-2 focus-visible:outline-ring',
                line.kind === 'group' && 'mt-3 bg-muted/70 font-semibold',
                (line.kind === 'choice' || line.kind === 'end') && 'text-muted-foreground',
                line.kind === 'text' && (line.block.type === 'sceneHeading' || line.block.type === 'characterCue') && 'font-semibold',
                index === groupIndex && 'ring-1 ring-inset ring-ring',
              )}>
                <SourceAction source={availableSource(line.source)} onLocate={onLocate}>
                  {label && <span className="me-2 text-xs">{label}</span>}
                  {text}
                </SourceAction>
              </li>
            )
          })}
        </ol>
        <div ref={tail} tabIndex={-1} className="outline-ring">
          {choiceStop && choiceStop.choices.length > 0 && (
            <div role="group" aria-label={t('script.playtest.prompt')} className="mt-3 grid gap-2">
              {choiceStop.choices.map((choice, index) => (
                <Button key={locationKey(choice.source)} type="button" variant="outline"
                  disabled={locked} focusableWhenDisabled
                  className="h-auto min-h-8 justify-start whitespace-pre-wrap py-1.5 text-left [overflow-wrap:anywhere] aria-disabled:opacity-50"
                  onClick={() => { choose(choice); setScrollIntent({ afterChoice: rows.length }) }}>
                  <span className="min-w-0">{choice.text.trim() || t('script.playtest.unnamedOption', { number: index + 1 })}</span>
                </Button>
              ))}
            </div>
          )}
          {stop?.kind === 'end' && !rows.some(({ line }) => line.kind === 'end' && !line.text.trim()) && (
            <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
              {t(empty ? 'script.playtest.empty' : 'script.playtest.end')}
            </p>
          )}
        </div>
      </div>
      <div className={cn('shrink-0 space-y-2 border-t border-border px-4 py-2', !status && issues.size === 0 && 'sr-only')}>
        <div role="status" className={cn('text-xs text-muted-foreground', !status && 'sr-only')}>{status}</div>
        <div aria-live="polite" className={cn(issues.size === 0 && 'sr-only')}>
          {issues.size > 0 && (
            <ul aria-label={t('script.playtest.diagnostics')} className="max-h-36 overflow-auto overscroll-contain rounded-md bg-muted/60 text-xs leading-relaxed text-foreground">
              {[...issues].map(([key, issue]) => (
                <li key={key}>
                  <SourceAction source={availableSource(issue.source)} onLocate={onLocate}>
                    {t(`script.playtest.issues.${issue.code}`)}
                  </SourceAction>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
