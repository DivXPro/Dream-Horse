import { createDramaSession, createEpisode, createMemoryEntityDictionary, snapshotRowFromSession } from '@dreamloom/script-core'
import type { ProductionImageNode, ProductionShot, Shot } from '@dreamloom/script-core'
import { expect, test, vi } from 'vitest'
import { createImageReviewTurn, IMAGE_REVIEW_POLL_MS } from '../src/agent/image-review.js'
import { executeScriptCommand } from '../src/agent/script-commands.js'
import { createAgentApi } from '../src/agent/tools/api.js'
import type { ScriptCommandName } from '../src/agent/tools/script.js'

function setup() {
  const session = createDramaSession({ dramaId: 'production-images', episodes: {} })
  const episodeId = createEpisode(session, { title: 'Episode' })
  const heading = session.getEpisodeBlocks(episodeId).find((block) => block.type === 'sceneHeading')!
  const roll = session.addProductionRoll(heading.sceneId)!
  const [shot] = session.getProductionShotsByRoll(roll.id)
  const run = (name: ScriptCommandName, input: unknown) =>
    executeScriptCommand({ session, dictionary: createMemoryEntityDictionary(), locale: 'en' }, name, input)
  function storyboard(id: Shot['id'], assetId: string, order: number) {
    session.upsertShot({ id, episodeId, sceneId: roll.sceneId, order, description: assetId, assetId, createdAt: 1 })
  }
  return { session, roll, shot: shot!, run, storyboard }
}

function imageNode(id: ProductionImageNode['id'], imageAssetId: string): ProductionImageNode {
  return { id, imageAssetId, kind: 'upload', prompt: '', createdAt: 1, updatedAt: 1 }
}

test('the production roll listing exposes the wired opening image for use as a reference', () => {
  const { session, roll, shot, run } = setup()
  const opening = imageNode('pimage_opening', 'asset_opening')
  const closing = imageNode('pimage_closing', 'asset_closing')
  session.upsertProductionRoll({ ...roll, imageNodes: [opening, closing] })
  session.upsertProductionShot({ ...shot, imageAssetId: 'asset_legacy', referenceFrameNodeIds: [opening.id, closing.id] })

  expect(run('get_production_rolls_by_scene', { sceneId: roll.sceneId })).toMatchObject({
    rolls: [{ shots: [{ id: shot.id, openingImageAssetId: 'asset_opening' }] }],
  })
})

test('bulk storyboard import saves a wired image for each filled or appended shot', () => {
  const { session, roll, shot, run, storyboard } = setup()
  storyboard('shot_wide', 'asset_wide', 0)
  storyboard('shot_hands', 'asset_hands', 1)
  const input = {
    rollId: roll.id,
    sketches: [{ sourceShotId: 'shot_wide', productionShotId: shot.id }, { sourceShotId: 'shot_hands' }],
  }
  const result = run('import_production_sketches', input) as { shotIds: string[] }
  const shots = session.getProductionShotsByRoll(roll.id)
  const nodes = session.getProductionRoll(roll.id)?.imageNodes
  expect(result.shotIds).toEqual([shot.id, shots[1]?.id])
  expect(shots.map(({ sourceShotId, text }) => [sourceShotId, text])).toEqual([
    ['shot_wide', 'asset_wide'], ['shot_hands', 'asset_hands'],
  ])
  expect(shots.map(({ referenceFrameNodeIds }) =>
    referenceFrameNodeIds?.map((id) => nodes?.find((node) => node.id === id)?.imageAssetId),
  )).toEqual([['asset_wide'], ['asset_hands']])
  expect(shots.map(({ imageAssetId }) => imageAssetId)).toEqual([undefined, undefined])
  expect(run('import_production_sketches', input)).toEqual({ rollId: roll.id, shotIds: [] })
  expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(2)
})

test.each(['update_production_shot', 'import_production_sketches'] as const)(
  '%s replaces only the opening wire after confirmation',
  (command) => {
    const { session, roll, shot, run, storyboard } = setup()
    const opening = imageNode('pimage_opening', 'asset_opening')
    const middle = imageNode('pimage_middle', 'asset_middle')
    const closing = imageNode('pimage_closing', 'asset_closing')
    const original = { ...shot, text: 'Keep this prompt', referenceFrameNodeIds: [opening.id, middle.id, closing.id] }
    const other: ProductionShot = { ...shot, id: 'pshot_other', order: 1, referenceFrameNodeIds: [opening.id] }
    session.upsertProductionRoll({ ...roll, imageNodes: [opening, middle, closing] })
    session.upsertProductionShots([original, other])
    storyboard('shot_replacement', 'asset_replacement', 0)
    const replace = (confirmedImageRevision?: string) => command === 'update_production_shot'
      ? run(command, { shotId: shot.id, imageAssetId: 'asset_replacement', confirmedImageRevision })
      : run(command, {
          rollId: roll.id,
          sketches: [{ sourceShotId: 'shot_replacement', productionShotId: shot.id, confirmedImageRevision }],
        })

    const pending = replace() as { replacements: { imageRevision: string }[] }
    expect(pending).toMatchObject({
      status: 'confirmation_required',
      replacements: [{ currentAssetId: 'asset_opening', canvasNodeId: opening.id }],
    })
    expect(session.getProductionShot(shot.id)).toEqual(original)
    expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(3)

    replace(pending.replacements[0]?.imageRevision)
    const nodes = session.getProductionRoll(roll.id)?.imageNodes
    const replacement = nodes?.find((node) => node.imageAssetId === 'asset_replacement')
    expect(replacement?.id).toBeDefined()
    expect(session.getProductionShot(shot.id)).toMatchObject({
      text: original.text,
      referenceFrameNodeIds: [replacement?.id, middle.id, closing.id],
    })
    expect(nodes).toEqual(expect.arrayContaining([opening, middle, closing]))
    expect(session.getProductionShot(other.id)).toEqual(other)
  },
)

test('direct image update reconnects an explicitly disconnected shot despite a matching legacy asset', () => {
  const { session, roll, shot, run } = setup()
  session.upsertProductionShot({
    ...shot, imageAssetId: 'asset_old', sketchSource: { kind: 'resource' }, referenceFrameNodeIds: [],
  })

  expect(run('update_production_shot', { shotId: shot.id, imageAssetId: 'asset_old' }))
    .toEqual({ updated: true, shotId: shot.id, imageAssetId: 'asset_old' })
  const [node] = session.getProductionRoll(roll.id)?.imageNodes ?? []
  expect(node).toMatchObject({ imageAssetId: 'asset_old' })
  expect(session.getProductionShot(shot.id)?.referenceFrameNodeIds).toEqual([node?.id])
})

test('a later frame with the requested asset does not count as the opening image', () => {
  const { session, roll, shot, run } = setup()
  const opening: ProductionImageNode = { id: 'pimage_empty', prompt: '', createdAt: 1, updatedAt: 1 }
  const closing = imageNode('pimage_closing', 'asset_closing')
  session.upsertProductionRoll({ ...roll, imageNodes: [opening, closing] })
  session.upsertProductionShot({ ...shot, referenceFrameNodeIds: [opening.id, closing.id] })

  const input = { shotId: shot.id, imageAssetId: 'asset_closing' }
  const pending = run('update_production_shot', input) as { replacements: { imageRevision: string }[] }
  expect(pending).toMatchObject({
    status: 'confirmation_required',
    replacements: [{ currentAssetId: null, canvasNodeId: opening.id }],
  })

  run('update_production_shot', { ...input, confirmedImageRevision: pending.replacements[0]?.imageRevision })
  const [newOpeningId, closingId] = session.getProductionShot(shot.id)?.referenceFrameNodeIds ?? []
  expect(closingId).toBe(closing.id)
  expect(newOpeningId).not.toBe(closing.id)
  expect(session.getProductionRoll(roll.id)?.imageNodes?.find(({ id }) => id === newOpeningId))
    .toMatchObject({ imageAssetId: 'asset_closing' })
})

test('image review recognizes a completed production shot job through the wired image', async () => {
  const { session, roll, shot } = setup()
  const opening = imageNode('pimage_generated', 'asset_generated')
  session.upsertProductionRoll({ ...roll, imageNodes: [opening] })
  session.upsertProductionShot({ ...shot, imageAssetId: 'asset_legacy', referenceFrameNodeIds: [opening.id] })
  const review = createImageReviewTurn({
    ...createAgentApi(session.dramaId, async () => { throw new Error('Unexpected API request') }),
    getImageJob: async () => ({ ok: true, value: {
      id: 'imgjob_review', status: 'succeeded', assetIds: ['asset_generated'], error: null,
    } }),
    scriptStore: {
      readSnapshot: async () => snapshotRowFromSession(session),
      readUpdates: async () => [],
      appendUpdates: async () => { throw new Error('Unexpected script write during review') },
    },
  }, session.dramaId, 'en')

  vi.useFakeTimers()
  try {
    const waiting = review.wait([{
      jobId: 'imgjob_review', tool: 'tool-generate_storyboard_image', targetId: shot.id, slot: 'scout',
    }], new AbortController().signal)
    await vi.advanceTimersByTimeAsync(IMAGE_REVIEW_POLL_MS)
    expect(await waiting).toContain('"status":"backfilled","assetId":"asset_generated"')
  } finally {
    vi.useRealTimers()
  }
})
