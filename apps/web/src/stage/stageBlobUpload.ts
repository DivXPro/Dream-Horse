import { LibraryError, stageFetch } from './api.js'

export const stageBlobChunkedThreshold = 4 * 1024 * 1024
export const stageBlobChunkSize = 4 * 1024 * 1024

function toHex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function sha256(data: ArrayBuffer) {
  return toHex(await crypto.subtle.digest('SHA-256', data))
}

function abortError(signal: AbortSignal) {
  return signal.reason instanceof Error ? signal.reason : new DOMException('Upload aborted', 'AbortError')
}

function retryable(error: unknown) {
  if (error instanceof LibraryError) {
    const status = (error.cause as { status?: number } | undefined)?.status
    return status === undefined || status >= 500
  }
  return true
}

async function withRetry<T>(task: () => Promise<T>, signal: AbortSignal, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    if (signal.aborted) throw abortError(signal)
    try {
      return await task()
    } catch (error) {
      if (signal.aborted || !retryable(error) || attempt >= attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt))
    }
  }
}

export async function uploadStageBlobChunked(
  root: string,
  fetchFn: typeof fetch,
  data: Blob,
  opts?: { signal?: AbortSignal; onProgress?: (value: number) => void },
): Promise<string> {
  const signal = opts?.signal ?? new AbortController().signal
  const bytes = await data.arrayBuffer()
  const digest = await sha256(bytes)
  const chunkSize = Math.min(stageBlobChunkSize, Math.max(256 * 1024, bytes.byteLength))
  const session = await stageFetch<{ uploadId: string; chunkCount: number }>(fetchFn, `${root}/uploads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sizeBytes: bytes.byteLength,
      sha256: digest,
      mimeType: data.type || 'application/octet-stream',
      chunkSize,
    }),
    signal,
  })
  const cancel = () => fetchFn(`${root}/uploads/${encodeURIComponent(session.uploadId)}`, {
    method: 'DELETE',
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined)
  try {
    for (let index = 0; index < session.chunkCount; index++) {
      if (signal.aborted) throw abortError(signal)
      const start = index * chunkSize
      const end = Math.min(bytes.byteLength, start + chunkSize)
      const chunk = bytes.slice(start, end)
      const chunkDigest = await sha256(chunk)
      await withRetry(() => stageFetch(fetchFn, `${root}/uploads/${encodeURIComponent(session.uploadId)}/chunks/${index}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': chunkDigest },
        body: chunk,
        signal,
      }), signal)
      opts?.onProgress?.((index + 1) / (session.chunkCount + 1))
    }
    const completed = await withRetry(() => stageFetch<{ blobId: string }>(
      fetchFn,
      `${root}/uploads/${encodeURIComponent(session.uploadId)}/complete`,
      { method: 'POST', signal },
    ), signal)
    opts?.onProgress?.(1)
    return completed.blobId
  } catch (error) {
    await cancel()
    throw error
  }
}
