import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import type { Character, SceneProduction, SceneProjection, Shot } from '@dreamloom/script-core'
import { charactersMissingAvatar, missingPrerequisites, totalShotSec } from '../src/components/RollCard.js'

const scene: SceneProjection = {
  sceneId: 'scene_001' as SceneProjection['sceneId'],
  episodeId: 'episode_001' as SceneProjection['episodeId'],
  headingBlockId: 'block_001' as SceneProjection['headingBlockId'],
  headingText: '内景. 旧货码头 - 夜',
  order: 0,
  intExt: 'INT',
  locationId: 'loc_dock' as SceneProjection['locationId'],
  locationName: '旧货码头',
  timeOfDay: '夜',
  blockIds: [],
  status: 'draft',
  warnings: [],
}

const withAvatar: Character = {
  id: 'char_a',
  name: '林晚',
  color: '#f00',
  avatarAssetId: 'asset_a',
  createdAt: 0,
}
const noAvatar: Character = { id: 'char_b', name: '老周', color: '#0f0', createdAt: 0 }

function shot(over: Partial<Shot> & Pick<Shot, 'id' | 'order'>): Shot {
  return {
    episodeId: 'episode_001',
    sceneId: 'scene_001',
    description: '镜头',
    createdAt: 0,
    ...over,
  } as Shot
}

/** 万事俱备的一份输入,各测试按需破坏某一项。 */
const readyInput = {
  scene,
  characters: [withAvatar],
  shots: [shot({ id: 'shot_1', order: 0, durationMs: 7000 }), shot({ id: 'shot_2', order: 1, durationMs: 8000 })],
  production: { sceneId: scene.sceneId, storyboardAssetId: 'asset_board' } as SceneProduction,
  budgetSec: 15,
}

test('totalShotSec sums durationMs and treats unset as 0', () => {
  expect(
    totalShotSec([
      shot({ id: 'a', order: 0, durationMs: 5500 }),
      shot({ id: 'b', order: 1 }),
      shot({ id: 'c', order: 2, durationMs: 4500 }),
    ]),
  ).toBe(10)
})

test('charactersMissingAvatar filters to characters without avatarAssetId', () => {
  expect(charactersMissingAvatar([withAvatar, noAvatar])).toEqual([noAvatar])
  expect(charactersMissingAvatar([withAvatar])).toEqual([])
})

test('all prerequisites met → empty missing list', () => {
  expect(missingPrerequisites(readyInput)).toEqual([])
})

test('unbound scene location is reported first', () => {
  const missing = missingPrerequisites({
    ...readyInput,
    scene: { ...scene, locationId: null },
  })
  expect(missing[0]).toBe('绑定场景地点')
})

test('characters missing avatars are listed by name', () => {
  const missing = missingPrerequisites({
    ...readyInput,
    characters: [withAvatar, noAvatar],
  })
  expect(missing).toContain('出场人物缺形象图:老周')
})

test('empty storyboard is reported; a duration sum off the budget is reported with both numbers', () => {
  expect(missingPrerequisites({ ...readyInput, shots: [] })).toContain('文字分镜为空')
  const missing = missingPrerequisites({
    ...readyInput,
    shots: [shot({ id: 'shot_1', order: 0, durationMs: 7000 })],
  })
  expect(missing.some((item) => item.includes('7s') && item.includes('15s'))).toBe(true)
})

test('unset storyboardAssetId blocks shooting; fractional sums compare exactly', () => {
  const missing = missingPrerequisites({
    ...readyInput,
    production: { sceneId: scene.sceneId } as SceneProduction,
  })
  expect(missing).toContain('分镜图未定稿')
  // 6.5 + 8.5 = 15 exactly → no duration complaint.
  expect(
    missingPrerequisites({
      ...readyInput,
      shots: [
        shot({ id: 'shot_1', order: 0, durationMs: 6500 }),
        shot({ id: 'shot_2', order: 1, durationMs: 8500 }),
      ],
    }),
  ).toEqual([])
})
