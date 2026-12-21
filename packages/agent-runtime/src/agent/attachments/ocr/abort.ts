export async function waitForOcrOperation<Result>(operation: Promise<Result>, signal?: AbortSignal): Promise<Result> {
  if (!signal) return operation
  let abort!: () => void
  const canceled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([canceled, operation])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
