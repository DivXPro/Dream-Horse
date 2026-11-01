import { describe, expect, it } from 'vitest'
import { DramaNotFoundError } from '../src/index.js'
import { createHttpDramaStore } from '../src/storage/http-store.js'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const row = {
  dramaId: 'drama_x',
  snapshotBytes: new Uint8Array([1]),
  frontier: 'f',
  version: new Uint8Array([2]),
  createdAt: 0,
}

describe('HttpDramaStore 的错误分类', () => {
  it('写入未注册剧目时抛出 DramaNotFoundError', async () => {
    const store = createHttpDramaStore(
      'http://api.test/api',
      'drama_x',
      async () => jsonResponse(404, { error: { code: 'DRAMA_NOT_FOUND', message: 'drama not found: drama_x' } }),
    )

    await expect(store.writeSnapshot(row)).rejects.toBeInstanceOf(DramaNotFoundError)
  })

  it('其它 404 仍是普通失败，不冒充剧目不存在', async () => {
    const store = createHttpDramaStore(
      'http://api.test/api',
      'drama_x',
      async () => jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'snapshot not found' } }),
    )

    const failure = store.writeSnapshot(row)
    await expect(failure).rejects.toThrow(/status 404/)
    await expect(failure).rejects.not.toBeInstanceOf(DramaNotFoundError)
  })
})
