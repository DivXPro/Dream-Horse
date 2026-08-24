import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { createDb } from './db/index.js'
import type { Db } from './db/index.js'
import { workspaceRoutes } from './routes/workspace.js'
import { entityRoutes } from './routes/entities.js'
import { assetRoutes } from './routes/assets.js'

export type BuildServerOptions = {
  dbPath: string
  assetsDir: string
  migrationsFolder?: string
  /**
   * Multipart upload cap in bytes (default 20 MiB — @fastify/multipart's
   * built-in default is 1 MiB, too small for avatars/location images).
   * Overridable so tests can exercise the oversize path with small buffers.
   */
  maxUploadBytes?: number
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
    assetsDir: string
  }
}

export const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const migrationsFolder =
    opts.migrationsFolder ?? new URL('../drizzle', import.meta.url).pathname
  const db = createDb(opts.dbPath, migrationsFolder)
  const app = Fastify({ logger: false })
  await app.register(multipart, {
    limits: { fileSize: opts.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES },
  })
  app.decorate('db', db)
  app.decorate('assetsDir', opts.assetsDir)
  app.get('/api/health', async () => ({ ok: true }))
  await app.register(workspaceRoutes)
  await app.register(entityRoutes)
  await app.register(assetRoutes)
  return app
}
