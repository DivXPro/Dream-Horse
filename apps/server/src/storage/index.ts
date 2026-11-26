import { S3Client } from '@aws-sdk/client-s3'
import { createLocalObjectStorage } from './local.js'
import { createS3ObjectStorage } from './s3.js'
import type { ObjectStorage } from './types.js'

export const DEFAULT_PRESIGN_TTL_SECONDS = 900

export type ObjectStorageConfig = {
  storage: ObjectStorage
  presignTtlSeconds: number
}

/**
 * Select a backend from the environment:
 *
 *   ASSET_STORAGE=local (default) | s3
 *   local -> ASSET_DIR ?? defaultLocalDir
 *   s3    -> requires S3_BUCKET; S3_REGION ?? AWS_REGION ?? us-east-1;
 *            optional S3_ENDPOINT (MinIO/R2/COS/OSS…), S3_PREFIX,
 *            S3_FORCE_PATH_STYLE; credentials come from the standard AWS_*
 *            env vars the SDK reads itself.
 *
 * S3_PRESIGN_TTL_SECONDS applies to both backends (local simply never signs).
 */
export function createObjectStorageFromEnv(opts: {
  env: Record<string, string | undefined>
  defaultLocalDir: string
}): ObjectStorageConfig {
  const { env, defaultLocalDir } = opts
  const kind = env['ASSET_STORAGE'] ?? 'local'
  const presignTtlSeconds =
    Number(env['S3_PRESIGN_TTL_SECONDS']) || DEFAULT_PRESIGN_TTL_SECONDS

  if (kind === 'local') {
    const directory = env['ASSET_DIR'] ?? defaultLocalDir
    return {
      storage: createLocalObjectStorage(directory),
      presignTtlSeconds,
    }
  }

  if (kind === 's3') {
    const bucket = env['S3_BUCKET']
    if (!bucket) throw new Error('ASSET_STORAGE=s3 requires S3_BUCKET to be set')
    const region = env['S3_REGION'] ?? env['AWS_REGION'] ?? 'us-east-1'
    const client = new S3Client({
      region,
      forcePathStyle: env['S3_FORCE_PATH_STYLE'] === 'true',
      ...(env['S3_ENDPOINT'] ? { endpoint: env['S3_ENDPOINT'] } : {}),
    })
    return {
      storage: createS3ObjectStorage({
        bucket,
        client,
        ...(env['S3_PREFIX'] ? { prefix: env['S3_PREFIX'] } : {}),
      }),
      presignTtlSeconds,
    }
  }

  throw new Error(`unknown ASSET_STORAGE "${kind}" (expected "local" or "s3")`)
}
