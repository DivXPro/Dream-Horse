import { expect, test } from 'vitest'
import { createDramaSession, DramaSnapshotSchema, type CanvasCard } from '@dreamloom/script-core'
import { createSeedanceVideoProvider } from '../../../server/src/videogen/providers/seedance.js'
import { addStageExport, canConnect, cardAsset, patchCard, removeCards } from './cards.js'
import { generationInputs, videoRequest } from './generation.js'

function card(id: string, kind: CanvasCard['kind'], inputs: string[]): CanvasCard {
  return { id, kind, inputs, position: { x: 0, y: 0 } }
}

test('同一卡片的移动与生成结果分别同步，撤销移动保留生成结果', () => {
  const source = createDramaSession()
  source.addCanvasCard(card('image', 'imageGen', []))
  const peer = createDramaSession()
  peer.importUpdate(source.exportUpdate())
  patchCard(source, 'image', { jobId: 'job' })
  patchCard(peer, 'image', { position: { x: -220, y: 70 } })
  patchCard(source, 'image', { jobId: undefined, assetId: 'generated' })
  peer.importUpdate(source.exportUpdate())
  source.importUpdate(peer.exportUpdate())
  expect(source.getCanvasCards()).toEqual(peer.getCanvasCards())
  expect(peer.getCanvasCards().image).toEqual({ ...card('image', 'imageGen', []), position: { x: -220, y: 70 }, assetId: 'generated' })
  expect(peer.undo()).toBe(true)
  expect(peer.getCanvasCards().image).toEqual({ ...card('image', 'imageGen', []), assetId: 'generated' })
})

test('场景台导出接入连续图片编辑，删除卡片连同引用可一次撤销', () => {
  const session = createDramaSession()
  session.addCanvasCard({ ...card('stage', 'stage', []), stageId: 'studio' })
  addStageExport(session, 'studio', 'image', '山顶', 'frame')
  const frame = Object.values(session.getCanvasCards()).find((item) => item.kind === 'image')!
  session.addCanvasCard(card('edit', 'imageEdit', [frame.id]))
  session.addCanvasCard(card('second', 'imageEdit', ['edit']))
  const snapshot = DramaSnapshotSchema.parse(session.exportSnapshot())
  const restored = createDramaSession(snapshot)
  const cards = restored.getCanvasCards()
  expect(cards).toEqual(session.getCanvasCards())
  expect(cardAsset(cards.second!, cards)).toBe('frame')
  expect(snapshot.productionRolls).toBeUndefined()
  expect(snapshot.productionShots).toBeUndefined()
  removeCards(restored, ['edit'], [])
  expect(restored.getCanvasCards().second?.inputs).toEqual([])
  patchCard(restored, 'edit', { assetId: 'late' })
  expect(restored.getCanvasCards().edit).toBeUndefined()
  restored.undo()
  expect(restored.getCanvasCards()).toEqual(cards)
})

test('视频生成只提交手动输入，按图片连线顺序使用首尾帧，混合媒体切换到参考模式', () => {
  const caps = createSeedanceVideoProvider({ apiKey: 'local' }).capabilities
  const target = { ...card('output', 'videoGen', ['text', 'opening', 'ending']), text: '推进', durationSec: 100 }
  const cards = {
    text: { ...card('text', 'text', []), text: '日落' },
    opening: { ...card('opening', 'image', []), assetId: 'sun' },
    ending: { ...card('ending', 'imageGen', []), assetId: 'moon' },
    audio: { ...card('audio', 'audio', []), assetId: 'music' },
    output: target,
  }
  const request = videoRequest(target, generationInputs(target, cards), caps)
  expect(request.supported).toBe(true)
  expect(request.body).toEqual({
    mode: 'image_to_video', prompt: '日落\n推进', autoReferences: false, durationSec: caps.durationRange[1],
    aspectRatio: caps.aspectRatios[0], resolution: caps.resolutions[0], firstFrameAssetId: 'sun', lastFrameAssetId: 'moon',
  })
  const mixed = { ...target, inputs: [...target.inputs, 'audio'] }
  const references = videoRequest(mixed, generationInputs(mixed, cards), caps)
  expect(references.body).toMatchObject({ referenceImageAssetIds: ['sun', 'moon'], referenceAudioAssetIds: ['music'] })
  expect(references.body.firstFrameAssetId).toBeUndefined()
  expect(videoRequest(target, generationInputs({ ...target, inputs: ['text'] }, cards), caps).body.mode).toBe('text_to_video')
  expect(canConnect(cards, 'audio', 'output')).toBe(true)
  expect(canConnect(cards, 'opening', 'output')).toBe(false)
  expect(canConnect(cards, 'output', 'output')).toBe(false)
  expect(canConnect(cards, 'audio', 'ending')).toBe(false)
})
