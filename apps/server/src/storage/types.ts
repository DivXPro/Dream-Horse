/**
 * Pluggable binary-object backend for the server's asset files.
 *
 * Keys are the `assets.id` values themselves — a backend may prepend its own
 * prefix (S3) or map the key straight onto a directory (local), but callers
 * always pass the bare asset id.
 */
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
  presignedGetUrl(key: string, expiresInSeconds: number): Promise<string | null>
}
