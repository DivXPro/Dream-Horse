import { useMemo } from 'react'
import { groupIntoBuckets, HISTORY_SCALES } from '@dreamloom/script-core'
import type { HistoryScale } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '../i18n/index.js'
import type { HistoryBatchSummary } from '../agent/history/api.js'
import { SegmentedTabs } from './SegmentedTabs.js'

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

export type ScriptHistoryPanelProps = {
  batches: readonly HistoryBatchSummary[]
  scale: HistoryScale
  onScaleChange: (scale: HistoryScale) => void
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
 * in the middle pane; its batch rows break the bucket down (`14:02 手动 · 3 块`)
 * so several edits inside one bucket stay distinguishable.
 *
 * Read-only by design: the panel selects versions, it never reverts them
 * (revert lives on the agent change card).
 */
export function ScriptHistoryPanel(props: ScriptHistoryPanelProps) {
  const { batches, scale, onScaleChange, selectedBucketStart, onSelectBucket, incomplete, loading } =
    props
  const { t, i18n } = useTranslation()
  const offsetMinutes = new Date().getTimezoneOffset()
  const buckets = useMemo(
    () => groupIntoBuckets(batches, scale, offsetMinutes),
    [batches, scale, offsetMinutes],
  )
  const { timeFormat, dateFormat } = useMemo(
    () => ({
      timeFormat: new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }),
      dateFormat: new Intl.DateTimeFormat(i18n.language, { month: 'numeric', day: 'numeric' }),
    }),
    [i18n.language],
  )
  const scaleOptions = HISTORY_SCALES.map((option) => ({
    key: option,
    label: t(SCALE_LABEL_KEY[option]),
  }))

  return (
    <div
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-3 overflow-auto p-4"
      data-testid="dl-history-panel"
    >
      <section>
        <h2 className="mb-2 text-sm font-medium">{t('script.history.tab')}</h2>
        <SegmentedTabs
          className="w-full"
          triggerClassName="px-1 text-xs font-normal"
          options={scaleOptions}
          value={scale}
          onChange={onScaleChange}
        />
      </section>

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

      <ul className="flex flex-col gap-1" data-testid="dl-history-buckets">
        {buckets.map((bucket) => {
          const selected = bucket.start === selectedBucketStart
          // 天桶是固定 24h 宽(跨 DST 不等于次日零点),只用起点标注。
          const label =
            scale === 'day'
              ? dateFormat.format(bucket.start)
              : `${dateFormat.format(bucket.start)} ${timeFormat.format(bucket.start)}`
          const blocks = bucket.items.reduce((sum, batch) => sum + batch.blockCount, 0)
          const sources = [
            ...new Set(bucket.items.map((batch) => t(SOURCE_LABEL_KEY[batch.source]))),
          ]
          return (
            <li key={bucket.start} className="flex flex-col">
              <button
                type="button"
                data-testid="dl-history-version"
                aria-current={selected ? 'true' : undefined}
                onClick={() => onSelectBucket(bucket.start, bucket.end)}
                className={cn(
                  'flex flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors duration-150',
                  selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted',
                )}
              >
                <span className="font-medium">{label}</span>
                <span className="text-muted-foreground">
                  {sources.join(' · ')}
                  {' · '}
                  {t('script.history.batch.blocks', { count: blocks })}
                </span>
              </button>
              <ul className="mt-0.5 flex flex-col gap-0.5 pl-3">
                {bucket.items.map((batch) => (
                  <li
                    key={batch.id}
                    data-testid="dl-history-batch"
                    className="flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground"
                  >
                    <span className="truncate">
                      {timeFormat.format(batch.startedAt)} {t(SOURCE_LABEL_KEY[batch.source])}
                      {batch.instruction ? ` · ${batch.instruction}` : ''}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {t('script.history.batch.blocks', { count: batch.blockCount })}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
