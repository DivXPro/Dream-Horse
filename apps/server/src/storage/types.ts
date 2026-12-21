/**
 * Pluggable binary-object backend for the server's asset files.
 *
 * Keys are caller-selected object identifiers such as an asset id or a
 * content-addressed Stage key. A backend may prepend its own prefix (S3) or
 * map the key onto a directory tree (local).
 */
/** Optional overrides baked into a presigned GET as S3 response-* headers. */
export type PresignedDownloadOptions = {
  contentType?: string
  contentDisposition?: string
}

export interface ObjectStorage {
  /** Persist bytes under `key`. */
  put(key: string, data: Buffer, contentType: string): Promise<void>
  /** Read bytes back, or null when the object does not exist. */
  get(key: string): Promise<Buffer | null>
  /** Remove the object. Idempotent — deleting a missing object is not an error. */
  delete(key: string): Promise<void>
  /**
   * A time-limited URL a client can fetch the object from directly, or null
   * when the backend cannot sign one (local disk — reads are proxied instead).
   */
  presignedGetUrl(
    key: string,
    expiresInSeconds: number,
    options?: PresignedDownloadOptions,
  ): Promise<string | null>
}
