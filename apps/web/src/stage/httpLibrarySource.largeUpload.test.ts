// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { buildServer } from '../../../server/src/server.js'
import { createLocalObjectStorage } from '../../../server/src/storage/local.js'
import { registerDrama } from '../../../server/src/tenancy.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'

type FastifyInstance = Awaited<ReturnType<typeof buildServer>>

function createStageTestFetch(app: FastifyInstance): typeof fetch {
  return async (input, init) => {
    const body = init?.body
    const payload = body instanceof ArrayBuffer
      ? Buffer.from(body)
      : ArrayBuffer.isView(body)
        ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
        : body as never
    const response = (await app.inject({
      method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
      url: String(input),
      ...(init?.headers ? { headers: init.headers as Record<string, string> } : {}),
      payload,
    })) as unknown as {
      statusCode: number
      rawPayload: Buffer
      headers: Record<string, string>
    }
    return new Response(response.statusCode === 204 ? null : new Uint8Array(response.rawPayload), {
      status: response.statusCode,
      headers: response.headers as Record<string, string>,
    })
  }
}

function deterministicBytes(size: number, seed: number): Buffer {
  const bytes = Buffer.allocUnsafe(size)
  let state = seed >>> 0
  for (let offset = 0; offset < size; offset += 4) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    bytes.writeUInt32LE(state, offset)
  }
  return bytes
}

test('single Studio library uploads 5, 20 and 50 MiB models through chunked storage', async () => {
  const assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-http-library-large-'))
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
    migrationsFolder: resolve(process.cwd(), '../server/drizzle'),
  })
  const dramaId = 'single-large'
  await registerDrama(app.db, dramaId)
  const source = createHttpLibrarySource({
    baseUrl: '',
    dramaId,
    fetchFn: createStageTestFetch(app),
    includeBuiltinMannequins: false,
  })
  try {
    for (const [index, mebibytes] of [5, 20, 50].entries()) {
      const size = mebibytes * 1024 * 1024
      const bytes = deterministicBytes(size, index + 1)
      const digest = createHash('sha256').update(bytes).digest('hex')
      const progress: number[] = []
      const blobId = await source.putBlob(new Blob([new Uint8Array(bytes)], { type: 'model/gltf-binary' }), {
        onProgress: (ratio) => progress.push(ratio),
      })
      expect(blobId).toBe(digest)
      expect(progress[progress.length - 1]).toBe(1)
      expect(progress.every((value, i) => i === 0 || value > progress[i - 1]!)).toBe(true)
      expect(await source.listBlobIds!()).toContain(blobId)
      await source.putEntry({
        id: `large-model-${mebibytes}`,
        kind: 'model',
        name: `Large model ${mebibytes}`,
        rig: 'static',
        blobId,
        contentHash: blobId,
        boneCount: 0,
        vertexCount: 0,
        createdAt: 1,
      })
      const stored = await app.inject({
        method: 'GET',
        url: `/api/dramas/${dramaId}/stage-library/blobs/${blobId}`,
      })
      expect(stored.statusCode, stored.body).toBe(200)
      expect(stored.rawPayload.length).toBe(size)
      expect(createHash('sha256').update(stored.rawPayload).digest('hex')).toBe(digest)
      expect(await source.listBlobIds!()).not.toContain(blobId)
      await source.deleteEntry(`large-model-${mebibytes}`)
      expect(await source.listBlobIds!()).not.toContain(blobId)
      const removed = await app.inject({
        method: 'GET',
        url: `/api/dramas/${dramaId}/stage-library/blobs/${blobId}`,
      })
      expect(removed.statusCode).toBe(404)
    }
  } finally {
    await app.close()
    rmSync(assetsDir, { recursive: true, force: true })
  }
}, 120_000)
