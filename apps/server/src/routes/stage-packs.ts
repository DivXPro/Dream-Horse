import type { FastifyInstance } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { scene3dCloneGroups } from '../db/schema.js'
import { installStagePackCategory, StagePackRegistry } from '../stage/packs.js'

export async function stagePackRoutes(app: FastifyInstance, { registry }: { registry: StagePackRegistry }) {
  app.get('/api/dramas/:dramaId/stage-packs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { refresh } = request.query as { refresh?: string }
    try {
      const catalog = await registry.catalog(refresh === '1')
      const groups = await app.db.select({ id: scene3dCloneGroups.id }).from(scene3dCloneGroups).where(and(
        eq(scene3dCloneGroups.dramaId, dramaId),
        eq(scene3dCloneGroups.state, 'committed'),
      ))
      const installed = new Set(groups.map((group) => group.id))
      return {
        packs: catalog.packs.map((pack) => ({
          ...pack,
          categories: pack.categories.map((category) => ({
            ...category, installed: installed.has(registry.groupId(dramaId, pack, category)),
          })),
        })),
      }
    } catch {
      return reply.code(503).send({ error: { code: 'STAGE_PACK_CATALOG_UNAVAILABLE', message: 'Stage pack catalog is unavailable' } })
    }
  })

  app.post('/api/dramas/:dramaId/stage-packs/:packId/:version/:categoryId', async (request, reply) => {
    const { dramaId, packId, version, categoryId } = request.params as {
      dramaId: string; packId: string; version: string; categoryId: string
    }
    let catalog
    try {
      catalog = await registry.catalog()
    } catch {
      return reply.code(503).send({ error: { code: 'STAGE_PACK_CATALOG_UNAVAILABLE', message: 'Stage pack catalog is unavailable' } })
    }
    const pack = catalog.packs.find((item) => item.id === packId && item.version === version)
    const category = pack?.categories.find((item) => item.id === categoryId)
    if (!pack || !category) {
      return reply.code(404).send({ error: { code: 'STAGE_PACK_NOT_FOUND', message: 'Stage pack category not found' } })
    }
    try {
      await installStagePackCategory(app.db, app.storage, registry, dramaId, request.tenant!.userId, pack, category)
      return reply.code(204).send()
    } catch (error) {
      request.log.error(error)
      return reply.code(502).send({ error: { code: 'STAGE_PACK_INSTALL_FAILED', message: 'Stage pack installation failed' } })
    }
  })
}
