import { describe, expect, test } from 'vitest'
import { composeImageBrief } from '../src/imagegen/service.js'

describe('composeImageBrief note', () => {
  test('note 追加在镜头行之后、内容行之前', () => {
    const prompt = composeImageBrief(
      { characters: ['阿黎'], shots: ['全景,码头'], note: '选中了道具「青铜罗经」' },
      '黄昏的码头',
    )
    expect(prompt).toBe(
      ['角色:阿黎', '镜头1:全景,码头', '规划说明:选中了道具「青铜罗经」', '内容:黄昏的码头'].join('\n'),
    )
  })

  test('无 note 时输出与现状一致', () => {
    const prompt = composeImageBrief({ characters: ['阿黎'] }, '黄昏的码头')
    expect(prompt).toBe(['角色:阿黎', '内容:黄昏的码头'].join('\n'))
  })
})
