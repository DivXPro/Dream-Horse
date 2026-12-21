import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requirePrincipal } from '../tenancy.js'
import {
  installStagePackCategory,
  installedStagePacks,
  isStagePackInstalled,
  type StagePackRegistry,
} from '../stage/packs.js'

export async function stagePackRoutes(app: FastifyInstance, { registry }: { registry: StagePackRegistry }) {
  async function list(request: FastifyRequest, reply: FastifyReply) {
    const { refresh } = request.query as { refresh?: string }
    try {
      const catalog = await registry.catalog(refresh === '1')
      const installed = await installedStagePacks(app.db, registry.repository)
      return {
        packs: catalog.packs.map((pack) => ({
          ...pack,
          categories: pack.categories.map((category) => ({
            ...category,
            installed: isStagePackInstalled(installed, registry, pack, category),
          })),
        })),
      }
    } catch {
      return reply.code(503).send({
        error: { code: 'STAGE_PACK_CATALOG_UNAVAILABLE', message: 'Stage pack catalog is unavailable' },
      })
    }
  }

  async function install(request: FastifyRequest, reply: FastifyReply) {
    const { packId, version, categoryId } = request.params as {
      packId: string; version: string; categoryId: string
    }
    let catalog
    try {
      catalog = await registry.catalog()
    } catch {
      return reply.code(503).send({
        error: { code: 'STAGE_PACK_CATALOG_UNAVAILABLE', message: 'Stage pack catalog is unavailable' },
      })
    }
    const pack = catalog.packs.find((item) => item.id === packId && item.version === version)
    const category = pack?.categories.find((item) => item.id === categoryId)
    if (!pack || !category) {
      return reply.code(404).send({ error: { code: 'STAGE_PACK_NOT_FOUND', message: 'Stage pack category not found' } })
    }
    try {
      await installStagePackCategory(app.db, app.storage, registry, requirePrincipal(request).userId, pack, category)
      return reply.code(204).send()
    } catch (error) {
      request.log.error(error)
      return reply.code(502).send({ error: { code: 'STAGE_PACK_INSTALL_FAILED', message: 'Stage pack installation failed' } })
    }
  }

  app.get('/api/stage-packs/previews', async () => {
    try {
      return { packs: await registry.previews() }
    } catch {
      return { packs: [] }
    }
  })
  app.get('/api/stage-packs', list)
  app.post('/api/stage-packs/:packId/:version/:categoryId', install)
  app.get('/api/dramas/:dramaId/stage-packs', list)
  app.post('/api/dramas/:dramaId/stage-packs/:packId/:version/:categoryId', install)
}
