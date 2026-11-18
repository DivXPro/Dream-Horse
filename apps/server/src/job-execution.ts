export const JOB_PROVIDER_TIMEOUT_MS = 5 * 60_000
export const JOB_SUBMIT_TIMEOUT_MS = 60_000
export const JOB_POLL_TIMEOUT_MS = 30_000
export const JOB_SUBMIT_LEASE_MS = 2 * 60_000
export const JOB_FINALIZE_LEASE_MS = 60_000
export const JOB_STALE_RUNNING_MS = 10 * 60_000
export const JOB_MAX_ATTEMPTS = 3

export class JobTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JobTimeoutError'
  }
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new JobTimeoutError(message)), ms)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function isTransientJobError(err: unknown): boolean {
  if (err instanceof JobTimeoutError) return true
  const message = err instanceof Error ? err.message : String(err)
  return /(429|rate.?limit|too many requests|timeout|timed out|ECONN|ETIMEDOUT|fetch failed|network|socket hang up|\b5\d\d\b)/i.test(
    message,
  )
}

export function retryDelayMs(attempt: number): number {
  const base = Math.min(60_000, 2_000 * 2 ** Math.max(0, attempt - 1))
  return base + Math.floor(Math.random() * 1_000)
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0
  const count = Math.min(Math.max(1, limit), items.length)
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        const current = index++
        if (current >= items.length) return
        await worker(items[current]!)
      }
    }),
  )
}
