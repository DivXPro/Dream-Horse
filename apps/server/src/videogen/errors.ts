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
