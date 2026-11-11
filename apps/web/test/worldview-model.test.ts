import { expect, test } from 'vitest'
import type { WorldSetting } from '@dreamloom/script-core'
import { createSettingsFromTemplate, WORLDVIEW_TEMPLATES } from '../src/worldview/templates.js'
import { moveWorldSetting, moveWorldSettingTo, sortWorldSettings } from '../src/worldview/ordering.js'

const existing: WorldSetting = {
  id: 'world_existing', name: '已有设定', content: '保留我', sortOrder: 4, createdAt: 1,
}

test('official templates append new normal settings without replacing existing data', () => {
  const template = WORLDVIEW_TEMPLATES.find((item) => item.id === 'short-drama')!
  let sequence = 0
  const created = createSettingsFromTemplate(template, [existing], (key) => key, 99, () => `world_new_${sequence++}`)
  expect(created.length).toBeGreaterThan(0)
  expect(created.map((item) => item.sortOrder)).toEqual(created.map((_, index) => 5 + index))
  expect(created.every((item) => item.createdAt === 99)).toBe(true)
  expect(new Set(created.map((item) => item.name)).size).toBe(created.length)
  expect(existing).toEqual({ id: 'world_existing', name: '已有设定', content: '保留我', sortOrder: 4, createdAt: 1 })
  expect(WORLDVIEW_TEMPLATES.map((item) => item.id)).toEqual(['short-drama', 'feature-film'])
})

test('moveWorldSetting swaps neighbors and normalizes contiguous order', () => {
  const settings = [
    { ...existing, id: 'a', sortOrder: 8 },
    { ...existing, id: 'b', sortOrder: 3 },
    { ...existing, id: 'c', sortOrder: 5 },
  ]
  expect(sortWorldSettings(settings).map((item) => item.id)).toEqual(['b', 'c', 'a'])
  const moved = moveWorldSetting(settings, 'c', 'up')
  expect(moved.map((item) => item.id)).toEqual(['c', 'b', 'a'])
  expect(moved.map((item) => item.sortOrder)).toEqual([0, 1, 2])
  expect(moveWorldSetting(settings, 'b', 'up').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldSetting(settings, 'a', 'down').map((item) => item.id)).toEqual(['b', 'c', 'a'])
})

test('moveWorldSettingTo reorders by target id, normalizes order and preserves inputs', () => {
  const settings = [
    { ...existing, id: 'a', sortOrder: 8 },
    { ...existing, id: 'b', sortOrder: 3 },
    { ...existing, id: 'c', sortOrder: 5 },
  ]
  const snapshot = structuredClone(settings)
  const moved = moveWorldSettingTo(settings, 'a', 'b')
  expect(moved.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  expect(moved.map((item) => item.sortOrder)).toEqual([0, 1, 2])
  expect(moveWorldSettingTo(settings, 'a', 'c').map((item) => item.id)).toEqual(['b', 'a', 'c'])
  expect(moveWorldSettingTo(settings, 'a', 'a').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldSettingTo(settings, 'missing', 'b').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldSettingTo(settings, 'a', 'missing').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(settings).toEqual(snapshot)
})
