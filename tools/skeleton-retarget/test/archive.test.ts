import { expect, it } from 'vitest'
import { conversionArchive } from '../workflow/archive'
import { readFileSync } from 'node:fs'

it('preserves original Manny bytes and binds the manifest to the exact reviewed GLB', async () => {
  const source = readFileSync(new URL('../../../apps/web/public/mannequins/manny.glb', import.meta.url))
  const output = readFileSync(new URL('../../../apps/web/public/mannequins/manny-mixamo.glb', import.meta.url))
  const args = { files: [{ path: 'model/manny.glb', bytes: source }], entryPath: 'model/manny.glb',
    item: { id: 'model', name: 'Manny', kind: 'model' as const, warnings: ['verify wrist'] },
    output, parameters: { sourceUnitScale: 1 }, target: output }
  const archive = await conversionArchive(args)
  expect(Buffer.compare(archive['source/model/manny.glb']!, source)).toBe(0)
  const manifest = JSON.parse(new TextDecoder().decode(archive['manifest.json']))
  expect(manifest.result.sha256).toHaveLength(64)
  expect(manifest.source.files[0].sha256).not.toBe(manifest.result.sha256)
  await expect(conversionArchive({ ...args, files: [{ path: '../other', bytes: source }] })).rejects.toThrow()
})
