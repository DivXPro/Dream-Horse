import { describe, expect, test } from 'vitest'
import { composeImageBrief } from '../src/imagegen/service.js'

describe('composeImageBrief note', () => {
  test('note 追加在镜头行之后、内容行之前', () => {
    const prompt = composeImageBrief(
      { characters: ['阿黎'], shots: ['全景,码头'], note: '选中了道具「青铜罗经」' },
      '黄昏的码头',
    )
    expect(prompt).toBe(
      ['角色:阿黎', '镜头 1:全景,码头', '规划说明:选中了道具「青铜罗经」', '内容:黄昏的码头'].join('\n'),
    )
  })

  test('无 note 时输出与现状一致', () => {
    const prompt = composeImageBrief({ characters: ['阿黎'] }, '黄昏的码头')
    expect(prompt).toBe(['角色:阿黎', '内容:黄昏的码头'].join('\n'))
  })

  test('英文剧目使用英文 composer 标签且保留创作文本', () => {
    const prompt = composeImageBrief(
      { artStyle: 'Noir', location: 'Harbor', characters: ['Lin', 'Zhou'], shots: ['Wide shot'], note: 'One frame' },
      'Lin enters the harbor office',
      'en',
    )
    expect(prompt).toBe([
      'Art style:Noir',
      'Location:Harbor',
      'Characters:Lin, Zhou',
      'Shot 1:Wide shot',
      'Planning note:One frame',
      'Content:Lin enters the harbor office',
    ].join('\n'))
  })
})
