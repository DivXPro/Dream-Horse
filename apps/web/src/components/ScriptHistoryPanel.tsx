import { useEffect, useMemo, useState } from 'react'
import { groupIntoBuckets, HISTORY_SCALES } from '@dreamloom/script-core'
import type { HistoryScale } from '@dreamloom/script-core'
import { CaretDown, CaretRight } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '../i18n/index.js'
import type { HistoryBatchSummary } from '../agent/history/api.js'

const SCALE_LABEL_KEY: Record<HistoryScale, string> = {
  '5m': 'script.history.scale.5m',
  '15m': 'script.history.scale.15m',
  '1h': 'script.history.scale.1h',
  day: 'script.history.scale.day',
}

const SOURCE_LABEL_KEY: Record<HistoryBatchSummary['source'], string> = {
  manual: 'script.history.source.manual',
  agent: 'script.history.source.agent',
  'quick-action': 'script.history.source.quickAction',
  revert: 'script.history.source.revert',
}

/** 批次来源的圆点色:手动偏蓝、Agent 偏紫,与版本记录里的来源标记一致。 */
const SOURCE_DOT_CLASS: Record<HistoryBatchSummary['source'], string> = {
  manual: 'bg-sky-500',
  agent: 'bg-violet-500',
  'quick-action': 'bg-teal-500',
  revert: 'bg-rose-400',
}

const DAY_MS = 24 * 60 * 60_000

export type ScriptHistoryPanelProps = {
  batches: readonly HistoryBatchSummary[]
  scale: HistoryScale
  onScaleChange: (scale: HistoryScale) => void
  /** Title of the episode whose versions are listed. */
  title?: string
  /** Bucket start (ms) of the version previewed in the middle pane, if any. */
  selectedBucketStart: number | null
  /** The selected bucket includes its end, so the preview can diff start → end. */
  onSelectBucket: (start: number, end: number) => void
  /** Some batch in the range was not reported successfully (gap banner). */
  incomplete: boolean
  loading: boolean
}

/**
 * Version history tab content: a time-scale switcher and the batches folded
 * into that scale's time buckets. Each bucket row picks the version previewed
 * in the middle pane and shows only its time; every per-edit detail stays
 * behind the row's arrow toggle, so repeated edits merge into one time card.
 *
 * Read-only by design: the panel selects versions, it never reverts them
 * (revert lives on the agent change card).
 */
export function ScriptHistoryPanel(props: ScriptHistoryPanelProps) {
  const {
    batches,
    scale,
    onScaleChange,
    title,
    selectedBucketStart,
    onSelectBucket,
    incomplete,
    loading,
  } = props
  const { t, i18n } = useTranslation()
  const [expandedBucketStart, setExpandedBucketStart] = useState<number | null>(null)
  const offsetMinutes = new Date().getTimezoneOffset()
  const buckets = useMemo(
    () => groupIntoBuckets(batches, scale, offsetMinutes),
    [batches, scale, offsetMinutes],
  )
  const { timeFormat, detailTimeFormat, dateFormat } = useMemo(() => {
    const hour12 =
      i18n.language.startsWith('zh') ||
      i18n.language.startsWith('en') ||
      i18n.language.startsWith('ja')
    return {
      timeFormat: new Intl.DateTimeFormat(i18n.language, {
        hour: 'numeric',
        minute: '2-digit',
        hour12,
      }),
      detailTimeFormat: new Intl.DateTimeFormat(i18n.language, {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
        hour12,
      }),
      dateFormat: new Intl.DateTimeFormat(i18n.language, { month: 'short', day: 'numeric' }),
    }
  }, [i18n.language])
  // 分组尺度变了,旧的桶起点不再对应任何卡片。
  useEffect(() => setExpandedBucketStart(null), [scale])
  const scaleOptions = HISTORY_SCALES.map((option) => ({
    key: option,
    label: t(SCALE_LABEL_KEY[option]),
  }))
  const now = Date.now()
  const relativeDay = (at: number): string => {
    const startOfDay = (value: number) => {
      const date = new Date(value)
      date.setHours(0, 0, 0, 0)
      return date.getTime()
    }
    const daysAgo = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS)
    if (daysAgo === 0) return t('script.history.today')
    if (daysAgo === 1) return t('script.history.yesterday')
    return dateFormat.format(at)
  }
  const displayTitle = title?.trim() || t('script.history.title')

  return (
    <div
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4 overflow-auto px-4 pt-4 pb-6"
      data-testid="dl-history-panel"
    >
      <header className="flex min-w-0 flex-col gap-0.5">
        <p className="text-xs font-medium text-muted-foreground">{t('script.history.tab')}</p>
        <h2
          className="truncate text-lg leading-6 font-semibold tracking-tight text-foreground"
          title={displayTitle}
          data-testid="dl-history-title"
        >
          {displayTitle}
        </h2>
      </header>

      <div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                data-testid="dl-history-scale"
                data-scale={scale}
                aria-label={`${t('script.history.groupBy')} ${t(SCALE_LABEL_KEY[scale])}`}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-muted px-2 text-xs text-muted-foreground transition-colors duration-150 hover:bg-muted/75 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
              >
                <span>{t('script.history.groupBy')}</span>
                <span className="font-medium text-foreground">{t(SCALE_LABEL_KEY[scale])}</span>
                <CaretDown aria-hidden className="size-3" weight="bold" />
              </button>
            }
          />
          <DropdownMenuContent align="start" className="min-w-36">
            <DropdownMenuRadioGroup
              value={scale}
              onValueChange={(value) => onScaleChange(value as HistoryScale)}
            >
              {scaleOptions.map((option) => (
                <DropdownMenuRadioItem
                  key={option.key}
                  value={option.key}
                  data-testid={`dl-history-scale-${option.key}`}
                  className="py-1.5"
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {incomplete ? (
        <p
          data-testid="dl-history-incomplete"
          className="rounded-md bg-amber-500/10 px-2 py-1 text-xs text-amber-700 dark:text-amber-400"
        >
          {t('script.history.incomplete')}
        </p>
      ) : null}

      {loading ? (
        <p className="text-xs text-muted-foreground">{t('script.history.preview.loading')}</p>
      ) : null}

      {buckets.length === 0 && !loading ? (
        <p className="text-xs text-muted-foreground">{t('script.history.empty')}</p>
      ) : null}

      <ul className="flex flex-col" data-testid="dl-history-buckets">
        {buckets.map((bucket, index) => {
          const selected = bucket.start === selectedBucketStart
          const previousSelected = index > 0 && buckets[index - 1]!.start === selectedBucketStart
          const expanded = bucket.start === expandedBucketStart
          const detailsId = `dl-history-details-${bucket.start}`
          // 每个时间卡片只列出出现过的修改者/来源,同一来源的多次改动合并。
          const sources = [...new Set(bucket.items.map((batch) => batch.source))]
          // 天桶是固定 24h 宽(跨 DST 不等于次日零点),只用起点标注。
          const label =
            scale === 'day'
              ? relativeDay(bucket.start)
              : t('script.history.bucketLabel', {
                  day: relativeDay(bucket.start),
                  time: timeFormat.format(bucket.start),
                })
          return (
            <li
              key={bucket.start}
              className={cn(
                'border-t border-border/70 first:border-t-0',
                (selected || previousSelected) && 'border-t-transparent',
              )}
            >
              <div
                className={cn(
                  'group/bucket -mx-2 flex w-[calc(100%+1rem)] items-start gap-1 rounded-xl py-3 pr-2 pl-2 transition-colors duration-150',
                  selected && 'bg-muted/80',
                )}
              >
                <button
                  type="button"
                  data-testid="dl-history-version"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => onSelectBucket(bucket.start, bucket.end)}
                  className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                >
                  <span className="truncate text-[15px] leading-6 font-medium tracking-[-0.01em] text-foreground">
                    {label}
                  </span>
                  <span className="flex flex-col gap-1">
                    {sources.map((source) => (
                      <span
                        key={source}
                        data-testid="dl-history-source"
                        className="flex min-w-0 items-center gap-2 text-xs leading-5"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            SOURCE_DOT_CLASS[source],
                          )}
                        />
                        <span className="min-w-0 truncate text-muted-foreground">
                          {t(SOURCE_LABEL_KEY[source])}
                        </span>
                      </span>
                    ))}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="dl-history-version-toggle"
                  aria-label={t('script.history.detail.toggle', { time: label })}
                  aria-expanded={expanded}
                  aria-controls={detailsId}
                  aria-hidden={!expanded && !selected}
                  inert={!expanded && !selected}
                  onClick={() =>
                    setExpandedBucketStart((current) => (current === bucket.start ? null : bucket.start))
                  }
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background/70 text-muted-foreground transition-opacity duration-150 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none',
                    expanded || selected ? 'opacity-100' : 'opacity-0',
                  )}
                >
                  <CaretRight
                    weight="bold"
                    className={cn(
                      'size-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none',
                      expanded && 'rotate-90',
                    )}
                  />
                </button>
              </div>
              {expanded ? (
                <div id={detailsId} data-testid="dl-history-details">
                  <div className="mt-2 ml-2 border-l border-border/70 py-2 pl-5">
                    {bucket.items.map((batch) => (
                      <div
                        key={batch.id}
                        className="relative pb-4 last:pb-0"
                        data-testid="dl-history-detail-item"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'absolute top-1.5 -left-[25px] size-2 rounded-full ring-4 ring-background',
                            SOURCE_DOT_CLASS[batch.source],
                          )}
                        />
                        <p className="text-sm leading-5">
                          <span className="font-medium text-foreground">
                            {t(SOURCE_LABEL_KEY[batch.source])}
                          </span>
                          <span className="text-muted-foreground">
                            {' '}
                            {t('script.history.detail.changedBlocks', {
                              count: batch.blockCount,
                            })}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                          {t('script.history.bucketLabel', {
                            day: relativeDay(batch.startedAt),
                            time: detailTimeFormat.format(batch.startedAt),
                          })}
                        </p>
                        {batch.instruction ? (
                          <p className="mt-1.5 line-clamp-3 rounded-md bg-muted/50 px-2 py-1.5 text-[11px] leading-5 text-muted-foreground">
                            {batch.instruction}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
