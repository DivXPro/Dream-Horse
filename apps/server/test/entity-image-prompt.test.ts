import { expect, test } from 'vitest'
import { composeSetImagePrompt } from '../src/imagegen/entity-image.js'

const set = {
  name: '旧货码头',
  description: '仓库面朝泊位，中间留出通道',
}

test('布景主图使用无角色空镜和简洁清晰的空间布局', () => {
  const prompt = composeSetImagePrompt(set, 'scout', '写实电影', true)
  expect(prompt).toContain('布景堪景空镜')
  expect(prompt).toContain('不出现任何角色')
  expect(prompt).toContain('完整展示布景空间')
  expect(prompt).toContain('布局简洁清晰')
  expect(prompt).toContain(set.description)
  expect(prompt).toContain('写实电影风格')
})

test('俯视图以主图空间为锚点并保持无角色简洁布局', () => {
  const prompt = composeSetImagePrompt(set, 'top_view', '写实电影', true)
  expect(prompt).toContain('俯视布局图')
  expect(prompt).toContain('正俯视')
  expect(prompt).toContain('不出现任何角色')
  expect(prompt).toContain('保持堪景主图')
  expect(prompt).toContain('按真实比例')
  expect(prompt).toContain('不添加文字')
  expect(prompt).toContain('尺寸标注')
  expect(prompt).toContain('比例尺')
  expect(prompt).toContain('布局简洁清晰')
  expect(prompt).toContain('写实电影风格')
})

test('布景多视角沿用空镜与简洁布局约束', () => {
  const prompt = composeSetImagePrompt(set, 'multi_view', undefined, true)
  expect(prompt).toContain('布景多视角堪景空镜')
  expect(prompt).toContain('全景、正面、侧面、俯视')
  expect(prompt).toContain('不出现任何角色')
  expect(prompt).toContain('布局简洁清晰')
  expect(prompt).toContain('保持同一布景的空间布局')
})
