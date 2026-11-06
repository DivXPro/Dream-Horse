import { describe, expect, test } from 'vitest'
import { mergeAgentReferences } from '../src/imagegen/agent-references.js'

describe('mergeAgentReferences', () => {
  test('锚定参考优先,collected 去重追加', () => {
    const out = mergeAgentReferences({
      anchorAssetIds: ['a1'],
      anchorLabels: ['角色「阿黎」形象图'],
      collected: [
        { assetId: 'a1', label: '重复,应被去重' },
        { assetId: 'p1', label: '道具「青铜罗经」设定图' },
      ],
      maxReferences: 4,
    })
    expect(out.referenceAssetIds).toEqual(['a1', 'p1'])
    expect(out.referenceLabels).toEqual(['角色「阿黎」形象图', '道具「青铜罗经」设定图'])
  })

  test('按 maxReferences 同步截断,尾部先丢', () => {
    const out = mergeAgentReferences({
      anchorAssetIds: ['a1', 'a2'],
      anchorLabels: ['锚1', '锚2'],
      collected: [
        { assetId: 'c1', label: '角色图' },
        { assetId: 'l1', label: '场地图' },
        { assetId: 'p1', label: '道具图' },
      ],
      maxReferences: 3,
    })
    expect(out.referenceAssetIds).toEqual(['a1', 'a2', 'c1'])
    expect(out.referenceLabels).toEqual(['锚1', '锚2', '角色图'])
  })

  test('anchorLabels 缺失或为空时补非空兜底,保持同序', () => {
    const out = mergeAgentReferences({
      anchorAssetIds: ['a1', 'a2', 'a3'],
      anchorLabels: ['锚1', ''],
      collected: [],
      maxReferences: 4,
    })
    expect(out.referenceLabels).toEqual(['锚1', '锚定参考图', '锚定参考图'])
  })

  test('空输入返回空数组', () => {
    expect(
      mergeAgentReferences({ anchorAssetIds: [], anchorLabels: [], collected: [], maxReferences: 4 }),
    ).toEqual({ referenceAssetIds: [], referenceLabels: [] })
  })
})
