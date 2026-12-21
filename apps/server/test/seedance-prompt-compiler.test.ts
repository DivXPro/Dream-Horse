import { describe, expect, test } from 'vitest'
import {
  compileSeedancePrompt,
  formatReferenceIndexes,
  groupSeedanceReferences,
} from '../src/videogen/prompt/seedanceCompiler.js'

describe('seedance prompt compiler', () => {
  test('formats 1-based reference runs', () => {
    expect(formatReferenceIndexes([0, 1, 3])).toBe('1-2、4')
    expect(formatReferenceIndexes([2])).toBe('3')
    expect(formatReferenceIndexes([])).toBe('')
  })

  test('groups character images and shared audio by first appearance', () => {
    const groups = groupSeedanceReferences({
      imageLabels: [
        '角色「林萧」形象图',
        '角色「林萧」定妆照',
        '角色「顾里」形象图',
        '布景「旧货码头」堪景图',
      ],
      audioLabels: ['角色「林萧」；角色「顾里」共用音色参考'],
    })
    expect(groups.map((group) => `${group.kind}:${group.name}`)).toEqual([
      'character:林萧',
      'character:顾里',
      'set:旧货码头',
    ])
    expect(groups[0]).toMatchObject({ imageIndexes: [0, 1], audioIndexes: [0] })
    expect(groups[1]).toMatchObject({ imageIndexes: [2], audioIndexes: [0] })
    expect(groups[2]).toMatchObject({ imageIndexes: [3] })
  })

  test('groups legacy location labels as sets', () => {
    expect(groupSeedanceReferences({ imageLabels: ['场地「旧货码头」堪景图'] })).toEqual([
      { kind: 'set', name: '旧货码头', imageIndexes: [0], videoIndexes: [], audioIndexes: [] },
    ])
  })

  test('appends a deterministic mapping block and keeps the narrative intact', () => {
    const compiled = compileSeedancePrompt({
      prompt: '林萧走进码头，顾里在船边等她。',
      imageLabels: [
        '角色「林萧」形象图',
        '角色「顾里」形象图',
        '布景「旧货码头」堪景图',
      ],
      audioLabels: ['角色「林萧」音色参考', '角色「顾里」音色参考'],
    })
    expect(compiled.prompt).toContain('林萧走进码头，顾里在船边等她。')
    expect(compiled.prompt).toContain('角色「林萧」：@图片1 为外观；@音频1 为音色。')
    expect(compiled.prompt).toContain('角色「顾里」：@图片2 为外观；@音频2 为音色。')
    expect(compiled.prompt).toContain('布景「旧货码头」：@图片3 为布景空间。')
    expect(compiled.images).toHaveLength(3)
    expect(compiled.audios).toHaveLength(2)
  })

  test('pure text prompts do not get an empty mapping block', () => {
    const compiled = compileSeedancePrompt({ prompt: '海鸥掠过黄昏的海面' })
    expect(compiled.prompt).toBe('海鸥掠过黄昏的海面')
  })

  test('keeps the exact purpose and scope of the prop image even with a prewritten mapping', () => {
    const purpose = '只补妆台右侧那一部手机的裂纹纹理，维持一部'
    const scope = '首个分镜至她从妆台拿起手机'
    const input = {
      prompt: '首个分镜右侧只有一部碎屏手机，她把那部手机拿起来。\n\n【参考素材映射】\n道具「碎屏手机」：@图片2 为道具外观。',
      imageLabels: ['Storyboard reference', '道具「碎屏手机」设定图'],
      imageUsages: [
        { kind: 'storyboard' as const, purpose: '仅参考对应分镜的构图和动作', scope: '对应编号的分镜' },
        { purpose, scope },
      ],
    }
    const { prompt } = compileSeedancePrompt(input)
    expect(prompt).toContain(`@图片2：用途 ${purpose}；作用范围 ${scope}。`)
    expect(prompt).not.toContain(`@图片1：用途 ${purpose}`)
    expect(prompt.match(/【参考素材映射】/g)).toHaveLength(1)
    expect(compileSeedancePrompt({ ...input, prompt }).prompt).toBe(prompt)
  })

  test('adds the storyboard role to an existing mapping without duplicating the block', () => {
    const storyboardEntry = '分镜参考图：@图片1 仅参考对应分镜的构图和动作'
    const input = {
      prompt: '海鸥掠过黄昏的海面\n\n【参考素材映射】\n布景「码头」：@图片2 为布景空间。',
      imageLabels: ['Storyboard reference', '布景「码头」'],
      imageUsages: [{ kind: 'storyboard' as const, purpose: '仅参考对应分镜的构图和动作', scope: '对应编号的分镜' }],
    }
    const { prompt } = compileSeedancePrompt(input)
    expect(prompt).toContain(`【参考素材映射】\n${storyboardEntry}`)
    expect(prompt).toContain('布景「码头」：@图片2 为布景空间。')
    expect(prompt.match(/【参考素材映射】/g)).toHaveLength(1)
    expect(compileSeedancePrompt({ ...input, prompt }).prompt).toBe(prompt)
  })

  test('negative prompt is appended once', () => {
    const compiled = compileSeedancePrompt({
      prompt: '夜戏\n\nAvoid: 模糊',
      negativePrompt: '模糊',
    })
    expect(compiled.prompt.match(/Avoid: 模糊/g)).toHaveLength(1)
  })

  test('rejects references outside the submitted content array', () => {
    expect(() =>
      compileSeedancePrompt({
        prompt: '参考@图片2',
        imageLabels: ['角色「林萧」形象图'],
      }),
    ).toThrow(/@图片2/)
  })

  test('edit videos use the edit role in the compiled manifest', () => {
    const compiled = compileSeedancePrompt({
      prompt: '把@视频1中的角色改成@图片1',
      imageLabels: ['角色「顾里」形象图'],
      videoLabels: ['待编辑视频'],
      videoRoles: ['edit'],
    })
    expect(compiled.videos).toEqual([
      { index: 1, id: 'video_1', label: '待编辑视频', role: 'edit' },
    ])
    expect(compiled.prompt).toContain('其他参考素材：@视频1 为视频参考。')
  })
})
