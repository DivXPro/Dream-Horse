import { expect, test } from 'vitest'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
import { createSettingsFromTemplate, WORLDBUILDING_TEMPLATES } from '../src/worldbuilding/templates.js'
import { moveWorldbuildingSetting, moveWorldbuildingSettingTo, sortWorldbuildingSettings } from '../src/worldbuilding/ordering.js'

const existing: WorldbuildingSetting = {
  id: 'world_existing', name: '已有设定', content: '保留我', sortOrder: 4, createdAt: 1,
}

test('official templates append new normal settings without replacing existing data', () => {
  const template = WORLDBUILDING_TEMPLATES.find((item) => item.id === 'short-drama')!
  let sequence = 0
  const created = createSettingsFromTemplate(template, [existing], (key) => key, 99, () => `world_new_${sequence++}`)
  expect(created.length).toBeGreaterThan(0)
  expect(created.map((item) => item.sortOrder)).toEqual(created.map((_, index) => 5 + index))
  expect(created.every((item) => item.createdAt === 99)).toBe(true)
  expect(new Set(created.map((item) => item.name)).size).toBe(created.length)
  expect(existing).toEqual({ id: 'world_existing', name: '已有设定', content: '保留我', sortOrder: 4, createdAt: 1 })
  expect(WORLDBUILDING_TEMPLATES.map((item) => item.id)).toEqual(['short-drama', 'feature-film'])
})

test('moveWorldbuildingSetting swaps neighbors and normalizes contiguous order', () => {
  const settings = [
    { ...existing, id: 'a', sortOrder: 8 },
    { ...existing, id: 'b', sortOrder: 3 },
    { ...existing, id: 'c', sortOrder: 5 },
  ]
  expect(sortWorldbuildingSettings(settings).map((item) => item.id)).toEqual(['b', 'c', 'a'])
  const moved = moveWorldbuildingSetting(settings, 'c', 'up')
  expect(moved.map((item) => item.id)).toEqual(['c', 'b', 'a'])
  expect(moved.map((item) => item.sortOrder)).toEqual([0, 1, 2])
  expect(moveWorldbuildingSetting(settings, 'b', 'up').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldbuildingSetting(settings, 'a', 'down').map((item) => item.id)).toEqual(['b', 'c', 'a'])
})

test('moveWorldbuildingSettingTo reorders by target id, normalizes order and preserves inputs', () => {
  const settings = [
    { ...existing, id: 'a', sortOrder: 8 },
    { ...existing, id: 'b', sortOrder: 3 },
    { ...existing, id: 'c', sortOrder: 5 },
  ]
  const snapshot = structuredClone(settings)
  const moved = moveWorldbuildingSettingTo(settings, 'a', 'b')
  expect(moved.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  expect(moved.map((item) => item.sortOrder)).toEqual([0, 1, 2])
  expect(moveWorldbuildingSettingTo(settings, 'a', 'c').map((item) => item.id)).toEqual(['b', 'a', 'c'])
  expect(moveWorldbuildingSettingTo(settings, 'a', 'a').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldbuildingSettingTo(settings, 'missing', 'b').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldbuildingSettingTo(settings, 'a', 'missing').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(settings).toEqual(snapshot)
})
