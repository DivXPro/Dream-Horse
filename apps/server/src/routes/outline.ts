import type { FastifyInstance, FastifyReply } from 'fastify'
import { and, asc, eq, max } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { DramaMedium } from '@dreamloom/script-core'
import {
  dramas,
  filmBeats,
  filmBlueprints,
  seriesEpisodeOutlines,
} from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'

type EpisodeOutlineDto = {
  episodeId: string
  synopsis: string
  durationMinutes: number | null
  createdAt: number
  updatedAt: number
}

type FilmBeatDto = {
  id: string
  actLabel: string
  sortOrder: number
  title: string
  summary: string
  beatType: string | null
  approxMinute: number | null
  createdAt: number
  updatedAt: number
}

type FilmBlueprintDto = {
  logline: string
  synopsis: string
  runtimeMinutes: number | null
  createdAt: number
  updatedAt: number
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'BAD_REQUEST', message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function wrongMedium(reply: FastifyReply, expected: DramaMedium) {
  return reply.code(409).send({
    error: {
      code: 'WRONG_DRAMA_MEDIUM',
      message: `this endpoint only supports ${expected} dramas`,
    },
  })
}

async function dramaIdFor(
  app: FastifyInstance,
  request: { params: unknown },
  reply: FastifyReply,
  medium: DramaMedium,
): Promise<string | null> {
  const { dramaId } = request.params as { dramaId: string }
  const row = (
    await app.db
      .select({ medium: dramas.medium })
      .from(dramas)
      .where(and(eq(dramas.id, dramaId), eq(dramas.userId, LOCAL_USER_ID)))
      .limit(1)
  )[0]
  if (!row) {
    notFound(reply, 'drama not found')
    return null
  }
  if (row.medium !== medium) {
    wrongMedium(reply, medium)
    return null
  }
  return dramaId
}

function normalizeString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.length > maxLength ? value.slice(0, maxLength) : value
  return trimmed
}

function normalizeOptionalMinutes(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 24 * 60) {
    return undefined
  }
  return Math.round(value)
}

function episodeOutlineDto(row: typeof seriesEpisodeOutlines.$inferSelect): EpisodeOutlineDto {
  return {
    episodeId: row.episodeId,
    synopsis: row.synopsis,
    durationMinutes: row.durationMinutes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function filmBeatDto(row: typeof filmBeats.$inferSelect): FilmBeatDto {
  return {
    id: row.id,
    actLabel: row.actLabel,
    sortOrder: row.sortOrder,
    title: row.title,
    summary: row.summary,
    beatType: row.beatType,
    approxMinute: row.approxMinute,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function filmBlueprintDto(row: typeof filmBlueprints.$inferSelect): FilmBlueprintDto {
  return {
    logline: row.logline,
    synopsis: row.synopsis,
    runtimeMinutes: row.runtimeMinutes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function outlineRoutes(app: FastifyInstance) {
  const db = app.db

  // ── 剧集：分集大纲 ────────────────────────────────────────────────────────

  app.get('/api/dramas/:dramaId/episode-outlines', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'series')
    if (!dramaId) return
    const rows = await db
      .select()
      .from(seriesEpisodeOutlines)
      .where(eq(seriesEpisodeOutlines.dramaId, dramaId))
      .orderBy(asc(seriesEpisodeOutlines.createdAt))
    return { outlines: rows.map(episodeOutlineDto) }
  })

  app.put('/api/dramas/:dramaId/episode-outlines/:episodeId', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'series')
    if (!dramaId) return
    const { episodeId } = request.params as { dramaId: string; episodeId: string }
    const body = request.body
    if (typeof body !== 'object' || body === null) {
      return badRequest(reply, 'invalid outline body')
    }
    const synopsis = normalizeString((body as { synopsis?: unknown }).synopsis, 100_000)
    if (synopsis === null) return badRequest(reply, 'synopsis must be a string')
    const rawDuration = (body as { durationMinutes?: unknown }).durationMinutes
    const durationMinutes = normalizeOptionalMinutes(rawDuration)
    if (rawDuration !== undefined && durationMinutes === undefined) {
      return badRequest(reply, 'durationMinutes must be null or a number between 0 and 1440')
    }
    const now = Date.now()
    await db
      .insert(seriesEpisodeOutlines)
      .values({
        dramaId,
        episodeId,
        synopsis,
        durationMinutes: durationMinutes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [seriesEpisodeOutlines.dramaId, seriesEpisodeOutlines.episodeId],
        set: {
          synopsis,
          durationMinutes: durationMinutes ?? null,
          updatedAt: now,
        },
      })
    return reply.code(204).send()
  })

  app.delete('/api/dramas/:dramaId/episode-outlines/:episodeId', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'series')
    if (!dramaId) return
    const { episodeId } = request.params as { dramaId: string; episodeId: string }
    await db
      .delete(seriesEpisodeOutlines)
      .where(and(
        eq(seriesEpisodeOutlines.dramaId, dramaId),
        eq(seriesEpisodeOutlines.episodeId, episodeId),
      ))
    return reply.code(204).send()
  })

  // ── 电影：全片蓝图 ────────────────────────────────────────────────────────

  app.get('/api/dramas/:dramaId/film-blueprint', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'film')
    if (!dramaId) return
    const [blueprint] = await db
      .select()
      .from(filmBlueprints)
      .where(eq(filmBlueprints.dramaId, dramaId))
      .limit(1)
    const beats = await db
      .select()
      .from(filmBeats)
      .where(eq(filmBeats.dramaId, dramaId))
      .orderBy(asc(filmBeats.sortOrder), asc(filmBeats.createdAt))
    return {
      blueprint: blueprint ? filmBlueprintDto(blueprint) : null,
      beats: beats.map(filmBeatDto),
    }
  })

  app.put('/api/dramas/:dramaId/film-blueprint', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'film')
    if (!dramaId) return
    const body = request.body
    if (typeof body !== 'object' || body === null) {
      return badRequest(reply, 'invalid blueprint body')
    }
    const logline = normalizeString((body as { logline?: unknown }).logline ?? '', 20_000)
    const synopsis = normalizeString((body as { synopsis?: unknown }).synopsis ?? '', 100_000)
    if (logline === null || synopsis === null) {
      return badRequest(reply, 'logline and synopsis must be strings')
    }
    const rawRuntime = (body as { runtimeMinutes?: unknown }).runtimeMinutes
    const runtimeMinutes = normalizeOptionalMinutes(rawRuntime)
    if (rawRuntime !== undefined && runtimeMinutes === undefined) {
      return badRequest(reply, 'runtimeMinutes must be null or a number between 0 and 1440')
    }
    const now = Date.now()
    await db
      .insert(filmBlueprints)
      .values({
        dramaId,
        logline,
        synopsis,
        runtimeMinutes: runtimeMinutes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: filmBlueprints.dramaId,
        set: {
          logline,
          synopsis,
          runtimeMinutes: runtimeMinutes ?? null,
          updatedAt: now,
        },
      })
    return reply.code(204).send()
  })

  app.post('/api/dramas/:dramaId/film-blueprint/beats', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'film')
    if (!dramaId) return
    const body = request.body
    if (typeof body !== 'object' || body === null) {
      return badRequest(reply, 'invalid beat body')
    }
    const title = normalizeString((body as { title?: unknown }).title, 240)?.trim() ?? ''
    if (!title) return badRequest(reply, 'title is required')
    const actLabel = normalizeString((body as { actLabel?: unknown }).actLabel, 80)?.trim() || '第一幕'
    const summary = normalizeString((body as { summary?: unknown }).summary ?? '', 100_000)
    const rawBeatType = (body as { beatType?: unknown }).beatType
    const beatType = rawBeatType === undefined ? null : normalizeString(rawBeatType, 80)
    if (summary === null || (rawBeatType !== undefined && beatType === null)) {
      return badRequest(reply, 'summary and beatType must be strings')
    }
    const rawMinute = (body as { approxMinute?: unknown }).approxMinute
    const approxMinute = normalizeOptionalMinutes(rawMinute)
    if (rawMinute !== undefined && approxMinute === undefined) {
      return badRequest(reply, 'approxMinute must be null or a number between 0 and 1440')
    }
    const maxRow = (await db
      .select({ value: max(filmBeats.sortOrder) })
      .from(filmBeats)
      .where(eq(filmBeats.dramaId, dramaId)))[0]
    const now = Date.now()
    const beat = {
      id: randomUUID(),
      dramaId,
      actLabel,
      sortOrder: (maxRow?.value ?? 0) + 1,
      title,
      summary,
      beatType: beatType?.trim() || null,
      approxMinute: approxMinute ?? null,
      createdAt: now,
      updatedAt: now,
    }
    await db.insert(filmBeats).values(beat)
    return reply.code(201).send(beat)
  })

  app.patch('/api/dramas/:dramaId/film-blueprint/beats/:beatId', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'film')
    if (!dramaId) return
    const { beatId } = request.params as { dramaId: string; beatId: string }
    const body = request.body
    if (typeof body !== 'object' || body === null) {
      return badRequest(reply, 'invalid beat body')
    }
    const patch: Partial<typeof filmBeats.$inferInsert> = { updatedAt: Date.now() }
    const rawTitle = (body as { title?: unknown }).title
    const rawActLabel = (body as { actLabel?: unknown }).actLabel
    const rawSummary = (body as { summary?: unknown }).summary
    const rawBeatType = (body as { beatType?: unknown }).beatType
    const rawApproxMinute = (body as { approxMinute?: unknown }).approxMinute
    if (rawTitle !== undefined) {
      const title = normalizeString(rawTitle, 240)?.trim() ?? ''
      if (!title) return badRequest(reply, 'title must be a non-empty string')
      patch.title = title
    }
    if (rawActLabel !== undefined) {
      const actLabel = normalizeString(rawActLabel, 80)?.trim() ?? ''
      if (!actLabel) return badRequest(reply, 'actLabel must be a non-empty string')
      patch.actLabel = actLabel
    }
    if (rawSummary !== undefined) {
      const summary = normalizeString(rawSummary, 100_000)
      if (summary === null) return badRequest(reply, 'summary must be a string')
      patch.summary = summary
    }
    if (rawBeatType !== undefined) {
      if (rawBeatType === null) {
        patch.beatType = null
      } else {
        const beatType = normalizeString(rawBeatType, 80)
        if (beatType === null) return badRequest(reply, 'beatType must be a string or null')
        patch.beatType = beatType.trim() || null
      }
    }
    if (rawApproxMinute !== undefined) {
      const approxMinute = normalizeOptionalMinutes(rawApproxMinute)
      if (approxMinute === undefined) {
        return badRequest(reply, 'approxMinute must be null or a number between 0 and 1440')
      }
      patch.approxMinute = approxMinute
    }
    if (Object.keys(patch).length === 1) return badRequest(reply, 'no fields to update')
    const rows = await db
      .update(filmBeats)
      .set(patch)
      .where(and(eq(filmBeats.id, beatId), eq(filmBeats.dramaId, dramaId)))
      .returning()
    if (!rows[0]) return notFound(reply, 'beat not found')
    return filmBeatDto(rows[0])
  })

  app.delete('/api/dramas/:dramaId/film-blueprint/beats/:beatId', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'film')
    if (!dramaId) return
    const { beatId } = request.params as { dramaId: string; beatId: string }
    const removed = await db
      .delete(filmBeats)
      .where(and(eq(filmBeats.id, beatId), eq(filmBeats.dramaId, dramaId)))
      .returning({ id: filmBeats.id })
    if (!removed[0]) return notFound(reply, 'beat not found')
    return reply.code(204).send()
  })

  app.put('/api/dramas/:dramaId/film-blueprint/beats/order', async (request, reply) => {
    const dramaId = await dramaIdFor(app, request, reply, 'film')
    if (!dramaId) return
    const body = request.body
    if (typeof body !== 'object' || body === null) {
      return badRequest(reply, 'invalid beat order body')
    }
    const beatIds = (body as { beatIds?: unknown }).beatIds
    if (!Array.isArray(beatIds) || !beatIds.every((id) => typeof id === 'string')) {
      return badRequest(reply, 'beatIds must be an array of strings')
    }
    if (new Set(beatIds).size !== beatIds.length) {
      return badRequest(reply, 'beatIds must not contain duplicates')
    }
    const beats = await db
      .select({ id: filmBeats.id })
      .from(filmBeats)
      .where(eq(filmBeats.dramaId, dramaId))
    if (beats.length !== beatIds.length || beats.some((beat) => !beatIds.includes(beat.id))) {
      return badRequest(reply, 'beatIds must contain every beat in this drama exactly once')
    }
    for (const [index, beatId] of beatIds.entries()) {
      await db
        .update(filmBeats)
        .set({ sortOrder: index + 1, updatedAt: Date.now() })
        .where(and(eq(filmBeats.id, beatId), eq(filmBeats.dramaId, dramaId)))
    }
    return reply.code(204).send()
  })
}
