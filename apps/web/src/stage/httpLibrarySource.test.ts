import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { runLibrarySourceContractTests } from '@dreamerbird/workbench/contract-tests'
import { LibraryError as CameraStudioLibraryError } from '@dreamerbird/workbench/library-source'
import { Library } from '@camera-sdk/assetLibrary/library.js'
import { attachProjectAssets } from '@camera-sdk/collaboration/projectModels.js'
import { scene3dLibraryEntries } from '../../../server/src/db/schema.js'
import { buildServer } from '../../../server/src/server.js'
import { createLocalObjectStorage } from '../../../server/src/storage/local.js'
import { registerDrama } from '../../../server/src/tenancy.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'

type FastifyInstance = Awaited<ReturnType<typeof buildServer>>

async function fileBytes(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(file)
  })
}

async function multipartBody(form: FormData) {
  const boundary = '----dreamloom-stage-test-boundary'
  const chunks: Buffer[] = []
  for (const [name, value] of form.entries()) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))
    if (typeof value === 'string') {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
    } else {
      chunks.push(Buffer.from(
        `Content-Disposition: form-data; name="${name}"; filename="${value.name}"\r\n` +
          `Content-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`,
      ))
      chunks.push(Buffer.from(await fileBytes(value)), Buffer.from('\r\n'))
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

function createStageTestFetch(app: FastifyInstance): typeof fetch {
  return async (input, init) => {
    const headers = { ...init?.headers } as Record<string, string>
    let payload = init?.body
    if (init?.body instanceof FormData) {
      const multipart = await multipartBody(init.body)
      payload = multipart.payload
      headers['content-type'] = multipart.contentType
    }
    const response = (await app.inject({
      method: init?.method ?? 'GET',
      url: String(input),
      headers,
      payload,
    } as never)) as unknown as {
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

runLibrarySourceContractTests(async () => {
  const assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-http-library-'))
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
    migrationsFolder: resolve(process.cwd(), '../server/drizzle'),
  })
  await registerDrama(app.db, 'w1')
  return {
    source: createHttpLibrarySource({
      baseUrl: '',
      dramaId: 'w1',
      fetchFn: createStageTestFetch(app),
      includeBuiltinMannequins: false,
    }),
    async cleanup() {
      await app.close()
      rmSync(assetsDir, { recursive: true, force: true })
    },
  }
})

test('resolves legacy scene poses without installing them and prefers stored entries', async () => {
  const assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-legacy-pose-'))
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
    migrationsFolder: resolve(process.cwd(), '../server/drizzle'),
  })
  try {
    const dramaId = 'legacy-poses'
    await registerDrama(app.db, dramaId)
    const options = { baseUrl: '', dramaId, fetchFn: createStageTestFetch(app) }
    const source = createHttpLibrarySource(options)
    const id = 'seed-pose-stand-relaxed'
    const pose = await source.getEntry(id)
    expect(pose).toMatchObject({ id, kind: 'pose', bones: { mixamorigHips: { rotation: expect.any(Array) } } })
    await expect(source.listEntries('pose')).resolves.toEqual([])
    await expect(source.getEntry('seed-pose-unknown')).resolves.toBeUndefined()
    await expect(createHttpLibrarySource({ ...options, projectOnly: true }).getEntry(id)).resolves.toBeUndefined()
    if (pose?.kind !== 'pose') throw new Error('Missing legacy pose')
    await source.putEntry({ ...pose, name: 'Stored pose' })
    await expect(source.getEntry(id)).resolves.toMatchObject({ id, name: 'Stored pose' })
  } finally {
    await app.close()
    rmSync(assetsDir, { recursive: true, force: true })
  }
})

test('persists only model and thumbnail blob references', async () => {
  const assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-http-library-refs-'))
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
    migrationsFolder: resolve(process.cwd(), '../server/drizzle'),
  })
  await registerDrama(app.db, 'w1')
  const source = createHttpLibrarySource({
    baseUrl: '',
    dramaId: 'w1',
    fetchFn: createStageTestFetch(app),
  })
  try {
    const progress: number[] = []
    const blobId = await source.putBlob(new Blob(['model']), {
      onProgress: (ratio) => progress.push(ratio),
    })
    const thumbnailId = await source.putBlob(new Blob(['thumbnail']))
    await source.putEntry({
      id: 'model-with-refs',
      kind: 'model',
      name: 'Model',
      rig: 'static',
      blobId,
      thumbnailId,
      contentHash: blobId,
      boneCount: 0,
      vertexCount: 0,
      createdAt: 1,
      ...{ metadata: { blobId: 'unrelated-field' } },
    })
    expect(progress).toEqual([1])
    const orphanId = await source.putBlob(new Blob(['failed-import-orphan']))
    await expect(source.listBlobIds!()).resolves.toEqual([orphanId])
    await source.deleteBlob(orphanId)
    await expect(source.listBlobIds!()).resolves.toEqual([])
    await expect(source.deleteBlob(blobId)).rejects.toMatchObject({ code: 'conflict' })
    await expect(source.deleteBlob(thumbnailId)).rejects.toMatchObject({ code: 'conflict' })
    await source.deleteEntry('model-with-refs')
    await expect(source.deleteBlob(blobId)).rejects.toMatchObject({ code: 'not-found' })
    await expect(source.deleteBlob(thumbnailId)).rejects.toMatchObject({ code: 'not-found' })
  } finally {
    await app.close()
    rmSync(assetsDir, { recursive: true, force: true })
  }
})

test('normalizes rejected getEntry requests as network errors', async () => {
  const cause = new TypeError('offline')
  const source = createHttpLibrarySource({
    baseUrl: '',
    dramaId: 'w1',
    fetchFn: (async () => { throw cause }) as typeof fetch,
  })
  const error = await source.getEntry('missing').catch((value: unknown) => value)
  expect(error).toBeInstanceOf(CameraStudioLibraryError)
  expect(error).toMatchObject({ name: 'LibraryError', code: 'network', cause })
})

test('joining full collaboration during a catalog read visits each host asset once', async () => {
  const assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-library-'))
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
    migrationsFolder: resolve(process.cwd(), '../server/drizzle'),
  })
  try {
    const dramaId = 'stage-library'
    await registerDrama(app.db, dramaId)
    const entries = Array.from({ length: 326 }, (_, index) => {
      const id = `stageasset_${index.toString(16).padStart(64, '0')}`
      const kind: 'pose' | 'animation' = index < 182 ? 'pose' : 'animation'
      const entryJson = { id, kind, name: id, rig: 'test', createdAt: 1 }
      return { id, kind, name: id, dramaId, scope: 'global' as const, entryJson, createdAt: 1, updatedAt: 1 }
    })
    await app.db.insert(scene3dLibraryEntries).values(entries)
    const source = createHttpLibrarySource({ baseUrl: '', dramaId, fetchFn: createStageTestFetch(app) })
    const errors: Error[] = []
    const library = new Library({ sources: [source], onError: error => errors.push(error) })
    const pending = library.listEntries()
    const project = attachProjectAssets(library)
    let leaving: ReturnType<typeof library.listEntries>
    try {
      project.sync({})
      expect((await pending).map(entry => entry.id)).toEqual(entries.map(entry => entry.id))
      expect(errors, errors[0]?.message).toHaveLength(0)
      leaving = library.listEntries()
    } finally {
      project.close()
    }
    expect(await leaving).toHaveLength(entries.length)
    expect(errors).toHaveLength(0)
  } finally {
    await app.close()
    rmSync(assetsDir, { recursive: true, force: true })
  }
})
