export type VideoGenErrorCode = 'PROVIDER_ERROR' | 'PROVIDER_NOT_CONFIGURED' | 'INVALID_REQUEST'

export class VideoGenError extends Error {
  constructor(
    readonly code: VideoGenErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'VideoGenError'
  }
}

export function isVideoGenError(err: unknown): err is VideoGenError {
  return err instanceof VideoGenError
}

const MEDIA_URL_CONTEXT = /\b(?:reference|source|input|media|asset|file|video|image|audio|url|uri|link|download|fetch)\b/i
const URL_FAILURE = /\b(?:expired?|expiry|ttl|stale|not\s+found|no\s+such\s+key|does\s+not\s+exist|unavailable|unreachable|invalid|404|410)\b|(?:failed|unable|could\s+not|cannot)\s+(?:to\s+)?(?:download|fetch|read|access)|download(?:ing)?\s+(?:failed|error)/i
const OUTPUT_DOWNLOAD_FAILURE = /\b(?:result|output|generated|rendered)\b[^.\n]{0,80}\b(?:url|download|fetch)\b/i
const NON_REFERENCE_LOOKUP_FAILURE = /\b(?:task|job|operation|endpoint|route|model)\b[^.\n]{0,80}\b(?:not\s+found|404|410)\b/i
const AUTH_FAILURE = /\b(?:api\s*key|credential|authentication|authorization|access\s+token|permission|unauthori[sz]ed|forbidden)\b/i

/**
 * True only when the provider rejected an input/reference URL. Output URL
 * downloads are deliberately excluded: retrying those would bill another
 * generation instead of refreshing the published references.
 */
export function isExpiredReferenceMediaError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return MEDIA_URL_CONTEXT.test(message) &&
    URL_FAILURE.test(message) &&
    !OUTPUT_DOWNLOAD_FAILURE.test(message) &&
    !NON_REFERENCE_LOOKUP_FAILURE.test(message) &&
    !AUTH_FAILURE.test(message)
}
