import { expect, test } from 'vitest'
import { createDramaSession, DramaSnapshotSchema, type CanvasCard } from '@dreamloom/script-core'
import { createSeedanceVideoProvider } from '../../../server/src/videogen/providers/seedance.js'
import { addStageExport, canConnect, canvasNodes, cardAsset, patchCard, patchImage, removeCards } from './cards.js'
import { availableVideoModes, generationInputs, videoRequest } from './generation.js'

function card(id: string, kind: CanvasCard['kind'], inputs: string[]): CanvasCard {
  return { id, kind, inputs, position: { x: 0, y: 0 } }
}

test('独立画布复用图片版本和文本格式，并保留连线类型和异步写入顺序', () => {
  const session = createDramaSession()
  session.addCanvasCard({ ...card('photo', 'image', []), assetId: 'first' })
  session.addCanvasCard({ ...card('description', 'text', ['photo']), text: '**雪山**', format: 'markdown' })
  session.addCanvasCard(card('output', 'imageGen', ['photo', 'description']))
  const firstUpload = patchImage(session, 'photo', {}, undefined, true)!
  const secondUpload = patchImage(session, 'photo', {}, undefined, true)!
  patchImage(session, 'photo', { name: '雪峰' })
  expect(patchImage(session, 'photo', { imageAssetId: 'stale' }, firstUpload.operationId)).toBeUndefined()
  patchImage(session, 'photo', { imageAssetId: 'second' }, secondUpload.operationId)
  patchImage(session, 'photo', { imageAssetId: 'first' })
  patchImage(session, 'output', { prompt: '日落', aspectRatio: '3:4', modelSelection: { provider: 'local', model: 'image' } })
  const reloaded = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  const cards = reloaded.getCanvasCards()
  const { images, texts } = canvasNodes(cards)
  expect(images.find((item) => item.id === 'photo')).toMatchObject({
    name: '雪峰', kind: 'upload', imageAssetId: 'first', imageVersionAssetIds: ['first', 'second'],
  })
  expect(images.find((item) => item.id === 'output')).toMatchObject({
    kind: 'generate', prompt: '日落', aspectRatio: '3:4', modelSelection: { provider: 'local', model: 'image' },
    referenceNodeIds: ['image:photo', 'text:description'],
  })
  expect(texts[0]).toMatchObject({ text: '**雪山**', format: 'markdown', referenceNodeIds: ['image:photo'] })
  expect(canConnect(cards, 'output', 'description', 'image')).toBe(false)
  patchImage(reloaded, 'output', { referenceNodeIds: ['image:photo'] })
  expect(canConnect(reloaded.getCanvasCards(), 'description', 'output', 'image')).toBe(false)
  expect(canConnect(reloaded.getCanvasCards(), 'description', 'output', 'text')).toBe(true)
  expect(reloaded.exportSnapshot().productionRolls).toBeUndefined()
})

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
  expect(request.frames).toEqual(['sun', 'moon'])
  expect(request.body).toEqual({
    mode: 'image_to_video', prompt: '日落\n推进', autoReferences: false, durationSec: caps.durationRange[1],
    aspectRatio: caps.aspectRatios[0], resolution: caps.resolutions[0], firstFrameAssetId: 'sun', lastFrameAssetId: 'moon',
  })
  const mixed = { ...target, inputs: [...target.inputs, 'audio'] }
  const references = videoRequest(mixed, generationInputs(mixed, cards), caps)
  expect(references.frames).toEqual([])
  expect(references.body).toMatchObject({ referenceImageAssetIds: ['sun', 'moon'], referenceAudioAssetIds: ['music'] })
  expect(references.body.firstFrameAssetId).toBeUndefined()
  expect(videoRequest(target, generationInputs({ ...target, inputs: ['text'] }, cards), caps).body.mode).toBe('text_to_video')
  expect(canConnect(cards, 'audio', 'output')).toBe(true)
  expect(canConnect(cards, 'opening', 'output')).toBe(false)
  expect(canConnect(cards, 'output', 'output')).toBe(false)
  expect(canConnect(cards, 'audio', 'ending')).toBe(false)
  const emptyOutput = { ...cards, output: { ...target, inputs: [] }, clip: { ...card('clip', 'video', []), assetId: 'clip-asset' } }
  expect(canConnect(emptyOutput, 'text', 'output', 'text')).toBe(true)
  expect(canConnect(emptyOutput, 'opening', 'output', 'image')).toBe(true)
  expect(canConnect(emptyOutput, 'audio', 'output', 'audio')).toBe(true)
  expect(canConnect(emptyOutput, 'clip', 'output', 'video')).toBe(true)
  expect(canConnect(emptyOutput, 'opening', 'output', 'video')).toBe(false)
  expect(canConnect(emptyOutput, 'audio', 'output', 'text')).toBe(false)
})

test('视频模式独立持久化，切换模式不修改输入连线', () => {
  const session = createDramaSession()
  session.addCanvasCard({ ...card('source', 'image', []), assetId: 'frame' })
  session.addCanvasCard({ ...card('output', 'videoGen', ['source']), videoModel: 'seedance' })
  patchCard(session, 'output', { videoMode: 'extend' })
  const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  expect(restored.getCanvasCards().output).toMatchObject({ videoMode: 'extend', inputs: ['source'] })
})

test('参考生成模式将混合媒体全部作为参考素材提交', () => {
  const caps = createSeedanceVideoProvider({ apiKey: 'local' }).capabilities
  const target = {
    ...card('output', 'videoGen', ['opening', 'ending', 'audio', 'clip']),
    text: '推进',
    videoMode: 'reference' as const,
  }
  const cards = {
    opening: { ...card('opening', 'image', []), assetId: 'sun' },
    ending: { ...card('ending', 'imageGen', []), assetId: 'moon' },
    audio: { ...card('audio', 'audio', []), assetId: 'music' },
    clip: { ...card('clip', 'video', []), assetId: 'clip-asset' },
    output: target,
  }
  const request = videoRequest(target, generationInputs(target, cards), caps)
  expect(request.mode).toBe('reference')
  expect(request.supported).toBe(true)
  expect(request.frames).toEqual([])
  expect(request.issues).toEqual([])
  expect(request.body).toMatchObject({
    mode: 'image_to_video',
    referenceImageAssetIds: ['sun', 'moon'],
    referenceVideoAssetIds: ['clip-asset'],
    referenceAudioAssetIds: ['music'],
  })
  expect(request.body.firstFrameAssetId).toBeUndefined()
  expect(request.body.lastFrameAssetId).toBeUndefined()
  expect(request.inputStates.opening).toEqual({ role: 'reference' })
})

test('首尾帧模式保留已有输入，图片超额或混入音视频时标记不匹配并阻止生成', () => {
  const caps = createSeedanceVideoProvider({ apiKey: 'local' }).capabilities
  const target = {
    ...card('output', 'videoGen', ['opening', 'ending', 'extra', 'audio']),
    text: '推进',
    videoMode: 'frames' as const,
  }
  const cards = {
    opening: { ...card('opening', 'image', []), assetId: 'sun' },
    ending: { ...card('ending', 'image', []), assetId: 'moon' },
    extra: { ...card('extra', 'image', []), assetId: 'star' },
    audio: { ...card('audio', 'audio', []), assetId: 'music' },
    output: target,
  }
  const request = videoRequest(target, generationInputs(target, cards), caps)
  expect(request.mode).toBe('frames')
  expect(request.supported).toBe(false)
  expect(request.frames).toEqual(['sun', 'moon'])
  expect(request.body).toMatchObject({
    mode: 'image_to_video',
    firstFrameAssetId: 'sun',
    lastFrameAssetId: 'moon',
  })
  expect(request.body.referenceImageAssetIds).toBeUndefined()
  expect(request.body.referenceAudioAssetIds).toBeUndefined()
  expect(request.issues).toEqual(expect.arrayContaining([
    { code: 'limit', mode: 'frames', kind: 'image', max: 2, count: 3 },
    { code: 'inputNotAccepted', mode: 'frames', kind: 'audio' },
  ]))
  expect(request.inputStates.opening).toEqual({ role: 'firstFrame' })
  expect(request.inputStates.ending).toEqual({ role: 'lastFrame' })
  expect(request.inputStates.extra).toMatchObject({ role: 'invalid' })
  expect(request.inputStates.audio).toMatchObject({ role: 'invalid' })

  const fixed = { ...target, inputs: ['opening', 'ending'] }
  const fixedRequest = videoRequest(fixed, generationInputs(fixed, cards), caps)
  expect(fixedRequest.supported).toBe(true)
  expect(fixedRequest.issues).toEqual([])
  const empty = { ...target, inputs: [] }
  expect(videoRequest(empty, generationInputs(empty, cards), caps).issues).toContainEqual({ code: 'firstFrameRequired' })
  const noLastFrame = { ...caps, supports: { ...caps.supports, lastFrame: false } }
  const noLastRequest = videoRequest(fixed, generationInputs(fixed, cards), noLastFrame)
  expect(noLastRequest.supported).toBe(false)
  expect(noLastRequest.issues).toContainEqual({ code: 'lastFrameUnsupported' })
})

test('视频延长模式仅接受一段原视频，其余输入保留并标记为不匹配', () => {
  const caps = createSeedanceVideoProvider({ apiKey: 'local' }).capabilities
  const target = {
    ...card('output', 'videoGen', ['clip', 'otherClip', 'image', 'audio']),
    text: '继续推进',
    videoMode: 'extend' as const,
  }
  const cards = {
    clip: { ...card('clip', 'video', []), assetId: 'clip-asset' },
    otherClip: { ...card('otherClip', 'video', []), assetId: 'other-asset' },
    image: { ...card('image', 'image', []), assetId: 'still' },
    audio: { ...card('audio', 'audio', []), assetId: 'music' },
    output: target,
  }
  const request = videoRequest(target, generationInputs(target, cards), caps)
  expect(request.mode).toBe('extend')
  expect(request.supported).toBe(false)
  expect(request.frames).toEqual([])
  expect(request.body).toMatchObject({
    mode: 'image_to_video',
    videoOperation: 'extend',
    referenceVideoAssetIds: ['clip-asset'],
  })
  expect(request.body.referenceImageAssetIds).toBeUndefined()
  expect(request.body.referenceAudioAssetIds).toBeUndefined()
  expect(request.body.firstFrameAssetId).toBeUndefined()
  expect(request.inputStates.clip).toEqual({ role: 'originalVideo' })
  expect(request.inputStates.otherClip).toMatchObject({ role: 'invalid' })
  expect(request.inputStates.image).toMatchObject({ role: 'invalid' })
  expect(request.inputStates.audio).toMatchObject({ role: 'invalid' })
  expect(request.issues).toEqual(expect.arrayContaining([
    { code: 'limit', mode: 'extend', kind: 'video', max: 1, count: 2 },
    { code: 'inputNotAccepted', mode: 'extend', kind: 'image' },
    { code: 'inputNotAccepted', mode: 'extend', kind: 'audio' },
  ]))

  const clean = { ...target, inputs: ['clip'] }
  const cleanRequest = videoRequest(clean, generationInputs(clean, cards), caps)
  expect(cleanRequest.supported).toBe(true)
  expect(cleanRequest.body).toMatchObject({ videoOperation: 'extend', referenceVideoAssetIds: ['clip-asset'] })
  const empty = { ...target, inputs: [] }
  expect(videoRequest(empty, generationInputs(empty, cards), caps).issues).toContainEqual({ code: 'sourceVideoRequired' })
})

test('模式入口按模型能力提供，已选但当前模型不支持的模式保留并阻止生成', () => {
  const caps = createSeedanceVideoProvider({ apiKey: 'local' }).capabilities
  expect(availableVideoModes(caps)).toEqual(['reference', 'frames', 'extend'])
  const limited = {
    ...caps,
    maxFrames: 1 as const,
    supports: { ...caps.supports, lastFrame: false, videoExtend: false },
  }
  expect(availableVideoModes(limited)).toEqual(['reference', 'frames'])
  const target = {
    ...card('output', 'videoGen', ['clip']),
    text: '继续',
    videoMode: 'extend' as const,
  }
  const cards = {
    clip: { ...card('clip', 'video', []), assetId: 'clip-asset' },
    output: target,
  }
  const request = videoRequest(target, generationInputs(target, cards), limited)
  expect(request.mode).toBe('extend')
  expect(request.supported).toBe(false)
  expect(request.issues).toEqual([{ code: 'modeUnavailable', mode: 'extend' }])
  expect(request.inputStates.clip).toMatchObject({
    role: 'invalid',
    issue: { code: 'modeUnavailable', mode: 'extend' },
  })
})
