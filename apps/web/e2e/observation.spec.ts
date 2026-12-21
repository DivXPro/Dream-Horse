import { expect, test } from '@playwright/test'
import type { StageRenderer } from '../src/stage/stageRendererFrame'

test('isolated observation returns a single dynamically sized PNG at each quality', async ({ page }) => {
  test.setTimeout(120_000)
  await page.route('**/stage-library/entries*', route => route.fulfill({ json: { entries: [] } }))
  await page.route('**/observation-host', route => route.fulfill({
    contentType: 'text/html', body: '<iframe src="/?stage-renderer" width="768" height="432"></iframe>',
  }))
  await page.goto('/observation-host')
  const frame = page.frames().find(f => f.url().includes('stage-renderer'))!
  await frame.waitForFunction(() => !!window.dreamloomStageRenderer)
  await frame.evaluate(async () => {
    const list = JSON.stringify([
      { key: 'Desk', primitive: 'box', position: { x: 0, y: 0, z: 0 } },
      { key: 'Ball', primitive: 'sphere', position: { x: 2, y: 0, z: 0 } },
    ])
    await window.dreamloomStageRenderer!.initialize({
      projectId: 'Observation test', dramaId: 'test', libraryBaseUrl: '', captureOnly: true,
    }, { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject: { Placements: { list } } } } } })
  })
  const capture = (camera: Parameters<StageRenderer['preview']>[0]) => frame.evaluate(async request => {
    const frames = await window.dreamloomStageRenderer!.preview(request, [0], new AbortController().signal)
    const bitmap = await createImageBitmap(new Blob([frames[0]!.data], { type: 'image/png' }))
    const result = [frames.length, bitmap.width, bitmap.height]
    bitmap.close()
    return result
  }, camera)
  const observe = 'object model:Desk'
  expect(await capture({ observe })).toEqual([1, 1024, 1024])
  expect(await capture({ observe, quality: 'draft' })).toEqual([1, 512, 512])
  expect(await capture({ observe, quality: 'high' })).toEqual([1, 1536, 1536])
  expect(await capture({ observe: 'structure' })).toEqual([1, 2048, 1024])
  expect(await capture({ observe: 'angle 45 20 model:Ball' })).toEqual([1, 512, 512])
  const [count, width, height] = await capture({ observe: 'scene' })
  expect(count).toBe(1)
  expect(width! % 512 + height! % 512).toBe(0)
})
