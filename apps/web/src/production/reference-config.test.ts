import { describe, expect, test } from 'vitest'
import type { ProductionRoll, ProductionSettings } from '@dreamloom/script-core'
import {
  imageSizeForAspectRatio,
  rollReferenceMode,
  rollShootSettings,
  rollUsesStoryboardReference,
} from './reference-config.js'

const roll = {
  id: 'roll_1',
  episodeId: 'episode_1',
  sceneId: 'scene_1',
  order: 0,
  createdAt: 0,
} as ProductionRoll

describe('胶片拍摄参数继承', () => {
  const defaults: ProductionSettings = {
    budgetSec: 15,
    artStyle: '写实电影',
    aspectRatio: '16:9',
    resolution: '1080p',
    model: 'model-default',
    productionLevel: 'classic',
  }

  test('未设置的旧胶片逐字段继承共享参数', () => {
    expect(rollShootSettings(roll, defaults)).toEqual(defaults)
  })

  test('单字段覆盖不影响其他继承字段、共享默认值或显式无风格', () => {
    const original = structuredClone(defaults)
    expect(
      rollShootSettings(
        { ...roll, artStyle: '', aspectRatio: '9:16', model: 'model-roll' },
        defaults,
      ),
    ).toEqual({
      ...defaults,
      artStyle: '',
      aspectRatio: '9:16',
      resolution: '1080p',
      model: 'model-roll',
      productionLevel: 'classic',
    })
    expect(defaults).toEqual(original)
  })
})

describe('胶片参考资源配置', () => {
  test('旧胶片缺省为 Agent 模式，显性模式可持久化', () => {
    expect(rollReferenceMode(roll)).toBe('agent')
    expect(rollReferenceMode({ ...roll, referenceMode: 'manual' })).toBe('manual')
  })

  test('旧胶片缺省使用分镜图参考，显性关闭可持久化', () => {
    expect(rollUsesStoryboardReference(roll)).toBe(true)
    expect(rollUsesStoryboardReference({ ...roll, useStoryboardReference: false })).toBe(false)
  })

  test.each([
    ['16:9', { width: 1920, height: 1080 }],
    ['9:16', { width: 1080, height: 1920 }],
    ['1:1', { width: 1024, height: 1024 }],
    ['4:3', { width: 1440, height: 1080 }],
    ['3:4', { width: 1080, height: 1440 }],
    ['adaptive', { width: 1920, height: 1080 }],
    [undefined, { width: 1920, height: 1080 }],
  ] as const)('画幅 %s 映射实际生图尺寸', (aspectRatio, expected) => {
    expect(imageSizeForAspectRatio(aspectRatio)).toEqual(expected)
  })
})
