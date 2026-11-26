export type ImageGenErrorCode = 'PROVIDER_ERROR' | 'PROVIDER_NOT_CONFIGURED' | 'INVALID_REQUEST'
  | 'REFERENCE_REQUIRED' | 'REFERENCE_IN_PROGRESS' | 'REFERENCE_CHANGED' | 'VERSION_NOT_FOUND'

export class ImageGenError extends Error {
  constructor(
    readonly code: ImageGenErrorCode,
    message: string,
    readonly blockingJobId?: string,
  ) {
    super(message)
    this.name = 'ImageGenError'
  }
}

export function isImageGenError(err: unknown): err is ImageGenError {
  return err instanceof ImageGenError
}
