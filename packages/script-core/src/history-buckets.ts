export type HistoryScale = '5m' | '15m' | '1h' | 'day'

/** Display order for the scale switcher. */
export const HISTORY_SCALES: readonly HistoryScale[] = ['5m', '15m', '1h', 'day']

const WIDTH_MS: Record<Exclude<HistoryScale, 'day'>, number> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
}

/** Width of one version bucket in ms (`day` is variable, callers use bucketEnd). */
export function bucketWidthMs(scale: HistoryScale): number {
  return scale === 'day' ? 24 * 60 * 60_000 : WIDTH_MS[scale]
}

/**
 * Start of the bucket containing `at`, aligned to the **local** clock.
 * `offsetMinutes` is `new Date(at).getTimezoneOffset()` — passed in explicitly
 * so tests are timezone-independent.
 */
export function bucketStart(at: number, scale: HistoryScale, offsetMinutes: number): number {
  const local = at - offsetMinutes * 60_000
  const width = bucketWidthMs(scale)
  return Math.floor(local / width) * width + offsetMinutes * 60_000
}

export type HistoryBucket<T> = { start: number; end: number; items: T[] }

/** Group time-stamped items into non-empty buckets, ascending by time. */
export function groupIntoBuckets<T extends { startedAt: number }>(
  items: readonly T[],
  scale: HistoryScale,
  offsetMinutes: number,
): HistoryBucket<T>[] {
  const buckets = new Map<number, T[]>()
  for (const item of items) {
    const start = bucketStart(item.startedAt, scale, offsetMinutes)
    const list = buckets.get(start)
    if (list) list.push(item)
    else buckets.set(start, [item])
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, list]) => ({
      start,
      end: start + bucketWidthMs(scale),
      items: list.sort((a, b) => a.startedAt - b.startedAt),
    }))
}
