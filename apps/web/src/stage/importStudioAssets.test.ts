import { expect, test, vi } from 'vitest'
import { createHttpLibrarySource } from './httpLibrarySource.js'
import { importStudioAssets, storeAsset } from './importStudioAssets.js'

test('imports only valid pose files with file provenance and reports skipped files', async () => {
  const source = createHttpLibrarySource({ baseUrl: '', dramaId: 'one' })
  source.listEntries = vi.fn().mockResolvedValue([])
  source.putEntry = vi.fn()
  const poseFile = (name: string, bones: unknown) => Object.assign(new File([], name), {
    text: async () => JSON.stringify({ rig: 'mixamo', bones }),
  })
  const result = await importStudioAssets([
    poseFile('Wave.pose.json', { head: { rotation: [0, 0, 0, 1] } }),
    poseFile('Bad.pose.json', { head: { rotation: [0, 1] } }),
    poseFile('Empty.pose.json', {}),
  ], 'pose', source)
  expect(result).toEqual({ count: 1, skipped: ['Bad.pose.json', 'Empty.pose.json'] })
  expect(source.putEntry).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Wave', kind: 'pose', studioOrigin: 'file', rig: 'mixamo',
  }))
})

test('cleans up the new blob if saving its entry fails', async () => {
  const source = createHttpLibrarySource({ baseUrl: '', dramaId: 'one' })
  source.putBlob = vi.fn().mockResolvedValue('new')
  source.deleteBlob = vi.fn().mockResolvedValue(undefined)
  source.putEntry = vi.fn().mockRejectedValue(new Error('save failed'))
  await expect(storeAsset(source, {
    id: 'a', kind: 'animation', name: 'Turn', contentHash: 'abc', rig: 'mixamo', createdAt: 1, blobId: '', duration: 2,
  }, new ArrayBuffer(4))).rejects.toThrow('save failed')
  expect(source.deleteBlob).toHaveBeenCalledWith('new')
})
