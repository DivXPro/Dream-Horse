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
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
    assetsDir: string
  }
}

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const migrationsFolder =
    opts.migrationsFolder ?? new URL('../drizzle', import.meta.url).pathname
  const db = createDb(opts.dbPath, migrationsFolder)
  const app = Fastify({ logger: false })
  await app.register(multipart)
  app.decorate('db', db)
  app.decorate('assetsDir', opts.assetsDir)
  app.get('/api/health', async () => ({ ok: true }))
  await app.register(workspaceRoutes)
  await app.register(entityRoutes)
  await app.register(assetRoutes)
  return app
}
