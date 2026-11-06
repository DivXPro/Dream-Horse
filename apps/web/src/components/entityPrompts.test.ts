import { expect, test } from 'vitest'
import type { Location } from '@dreamloom/script-core'
import { locationPrompt, locationTopViewPrompt } from './entityPrompts.js'

const location = {
  name: '旧货码头',
  description: '仓库面朝泊位，中间留出通道',
} as Location

test('场地主图使用无人物空镜和简洁清晰的空间布局', () => {
  const prompt = locationPrompt(location, '写实电影')
  expect(prompt).toContain('场景堪景空镜')
  expect(prompt).toContain('不出现任何人物')
  expect(prompt).toContain('完整展示场地空间')
  expect(prompt).toContain('布局简洁清晰')
  expect(prompt).toContain(location.description)
  expect(prompt).toContain('写实电影风格')
})

test('俯视图以主图空间为锚点并保持无人物简洁布局', () => {
  const prompt = locationTopViewPrompt(location, '写实电影')
  expect(prompt).toContain('俯视布局图')
  expect(prompt).toContain('正俯视')
  expect(prompt).toContain('不出现任何人物')
  expect(prompt).toContain('保持堪景主图')
  expect(prompt).toContain('布局简洁清晰')
  expect(prompt).toContain('写实电影风格')
})

test('场地多视角沿用空镜与简洁布局约束', () => {
  const prompt = locationPrompt(location, undefined, true)
  expect(prompt).toContain('场景多视角堪景空镜')
  expect(prompt).toContain('全景、正面、侧面、俯视')
  expect(prompt).toContain('不出现任何人物')
  expect(prompt).toContain('布局简洁清晰')
  expect(prompt).toContain('保持同一场景的空间布局')
})
