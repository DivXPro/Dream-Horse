import { expect, test, vi } from 'vitest'
import type { AgentApi } from '../src/agent/tools/api.js'
import { createAssetImageTurn } from '../src/agent/tools/asset-images.js'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function apiWithImage(data = TINY_PNG, mimeType = 'image/png') {
  const readAssetContent = vi.fn<AgentApi['readAssetContent']>(async () => ({
    ok: true,
    value: { mimeType, data },
  }))
  return { api: { readAssetContent }, readAssetContent }
}

async function execute(turn: ReturnType<typeof createAssetImageTurn>, input: unknown) {
  if (!turn.tool.execute) throw new Error('read_asset_image has no execute')
  return turn.tool.execute(input as never, { toolCallId: 'asset-image', messages: [], context: {} })
}

test('reads an image asset and exposes its original bytes to the vision model', async () => {
  const { api, readAssetContent } = apiWithImage()
  const turn = createAssetImageTurn(api, 'zh-CN', { supportedMediaTypes: ['image/png'] })

  expect(await execute(turn, { assetId: 'asset_ref' })).toEqual({
    assetId: 'asset_ref', mimeType: 'image/png', width: 1, height: 1, bytes: TINY_PNG.length,
  })
  expect(readAssetContent).toHaveBeenCalledExactlyOnceWith('asset_ref', undefined)
  expect(turn.hasImages).toBe(true)
  expect(turn.modelMessage()).toEqual({
    role: 'user',
    content: [
      expect.objectContaining({ type: 'text', text: expect.stringContaining('asset_ref') }),
      expect.objectContaining({
        type: 'file', mediaType: 'image/png', data: new Uint8Array(TINY_PNG),
      }),
    ],
  })
  turn.clear()
  expect(turn.hasImages).toBe(false)
  expect(turn.modelMessage()).toBeUndefined()
})

test('rejects unsupported formats and malformed image bytes without attaching them', async () => {
  const jpeg = apiWithImage(Buffer.from('not a jpeg'), 'image/jpeg')
  const unsupported = createAssetImageTurn(jpeg.api, 'zh-CN', { supportedMediaTypes: ['image/png'] })
  expect(await execute(unsupported, { assetId: 'asset_jpeg' })).toMatchObject({
    error: { code: 'ASSET_IMAGE_UNSUPPORTED' },
  })

  const invalid = apiWithImage(Buffer.from('not a png'), 'image/png')
  const malformed = createAssetImageTurn(invalid.api, 'zh-CN', { supportedMediaTypes: ['image/png'] })
  expect(await execute(malformed, { assetId: 'asset_bad' })).toMatchObject({
    error: { code: 'ASSET_IMAGE_INVALID' },
  })
  expect(unsupported.hasImages).toBe(false)
  expect(malformed.hasImages).toBe(false)
})

test('rejects an asset larger than the per-image byte limit', async () => {
  const { api } = apiWithImage()
  const turn = createAssetImageTurn(api, 'zh-CN', { supportedMediaTypes: ['image/png'], maxBytes: 8 })

  expect(await execute(turn, { assetId: 'asset_large' })).toMatchObject({
    error: { code: 'ASSET_IMAGE_TOO_LARGE' },
  })
  expect(turn.hasImages).toBe(false)
})

test('parallel reads cannot exceed the turn image limit', async () => {
  const { api } = apiWithImage()
  const turn = createAssetImageTurn(api, 'zh-CN', { supportedMediaTypes: ['image/png'], maxImages: 1 })
  const outcomes = await Promise.all([
    execute(turn, { assetId: 'asset_first' }),
    execute(turn, { assetId: 'asset_second' }),
  ])

  expect(outcomes).toEqual([
    expect.objectContaining({ assetId: 'asset_first' }),
    expect.objectContaining({ error: expect.objectContaining({ code: 'ASSET_IMAGE_LIMIT_REACHED' }) }),
  ])
})
