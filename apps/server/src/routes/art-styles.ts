import { ART_STYLE_PROMPT_LIMIT } from '@dreamloom/script-core'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { createArtStyle, listArtStyles, listDramaArtStyles, updateArtStyle } from '../art-styles.js'
import { requirePrincipal, requireTenant } from '../tenancy.js'

function validReference(value: string): boolean {
  if (/^production\/styles\/[a-z0-9-]+\.webp$/.test(value)) return true
  if (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

const content = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500),
  film: z.string().trim().max(160),
  imagePrompt: z.string().trim().min(1).max(ART_STYLE_PROMPT_LIMIT),
  videoPrompt: z.string().trim().min(1).max(ART_STYLE_PROMPT_LIMIT),
  referenceImage: z.string().trim().max(384 * 1024).refine(validReference).nullable(),
})
const createBody = content.extend({
  description: content.shape.description.default(''),
  film: content.shape.film.default(''),
  referenceImage: content.shape.referenceImage.default(null),
}).strict()
const patchBody = content.extend({ archived: z.boolean() }).partial().strict()
const listPath = '/api/art-styles'
const manageScope = 'drama:write'

function error(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } })
}

export function artStyleRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { includeArchived?: string } }>(listPath, async (request, reply) => {
    const principal = requirePrincipal(request)
    const styles = await listArtStyles(app.db, principal.userId)
    reply.header('cache-control', 'no-store')
    return { styles: request.query.includeArchived === '1' ? styles : styles.filter(({ archived }) => !archived) }
  })

  app.get<{ Querystring: { includeArchived?: string } }>('/api/dramas/:dramaId/art-styles', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const styles = await listDramaArtStyles(app.db, dramaId)
    reply.header('cache-control', 'no-store')
    return { styles: request.query.includeArchived === '1' ? styles : styles.filter(({ archived }) => !archived) }
  })

  app.post(listPath, async (request, reply) => {
    const principal = requirePrincipal(request)
    if (principal.actorType !== 'user' || !principal.scopes.includes(manageScope)) {
      return error(reply, 403, 'ART_STYLE_WRITE_FORBIDDEN', 'art style editing is unavailable to this identity')
    }
    const body = createBody.safeParse(request.body)
    if (!body.success) return error(reply, 400, 'BAD_REQUEST', body.error.issues[0]!.message)
    return reply.code(201).send({ style: await createArtStyle(app.db, principal.userId, body.data) })
  })

  app.patch<{ Params: { id: string } }>(`${listPath}/:id`, async (request, reply) => {
    const principal = requirePrincipal(request)
    if (principal.actorType !== 'user' || !principal.scopes.includes(manageScope)) {
      return error(reply, 403, 'ART_STYLE_WRITE_FORBIDDEN', 'art style editing is unavailable to this identity')
    }
    const body = patchBody.safeParse(request.body)
    if (!body.success) return error(reply, 400, 'BAD_REQUEST', body.error.issues[0]!.message)
    if (Object.keys(body.data).length === 0) return error(reply, 400, 'BAD_REQUEST', 'provide at least one art style field')
    const style = await updateArtStyle(app.db, principal.userId, request.params.id, body.data)
    if (!style) return error(reply, 404, 'ART_STYLE_NOT_FOUND', 'art style not found')
    return { style }
  })
}
