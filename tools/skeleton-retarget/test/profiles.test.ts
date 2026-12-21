import { describe, expect, it } from 'vitest'
import { createMapping, validateSkeleton } from '../src/index'
import type { Skeleton } from '../src/index'

const transform = {
  translation: [0, 0, 0] as const,
  rotation: [0, 0, 0, 1] as const,
  scale: [1, 1, 1] as const,
}

function skeleton(names: string[]): Skeleton {
  return { joints: names.map((name, index) => ({
    id: name, name, parentId: index === 0 ? null : names[index - 1]!, rest: transform,
  })) }
}

describe('skeleton profiles', () => {
  it('maps Mixamo and UE5 in either direction, including fingers', () => {
    const mixamo = skeleton(['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:LeftArm', 'mixamorig:LeftHandIndex1'])
    const ue = skeleton(['pelvis', 'spine_01', 'upperarm_l', 'index_01_l'])
    const forward = createMapping(mixamo, ue, 'mixamo', 'ue5')
    const reverse = createMapping(ue, mixamo, 'ue5', 'mixamo')
    expect(forward.pairs).toContainEqual({ semantic: 'leftIndex1', sourceId: 'mixamorig:LeftHandIndex1', targetId: 'index_01_l' })
    expect(reverse.pairs).toContainEqual({ semantic: 'leftArm', sourceId: 'upperarm_l', targetId: 'mixamorig:LeftArm' })
  })

  it('reports missing required joints and ambiguous names rather than guessing', () => {
    const source = skeleton(['mixamorigHips', 'mixamorig:Hips'])
    const result = createMapping(source, skeleton(['pelvis']), 'mixamo', 'ue5')
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'ambiguous_joint', severity: 'error', semantic: 'hips' }),
      expect.objectContaining({ code: 'missing_joint', severity: 'error' }),
    ]))
    expect(result.pairs.find((pair) => pair.semantic === 'hips')).toBeUndefined()
  })

  it('rejects duplicate ids, missing parents and cycles', () => {
    const input: Skeleton = { joints: [
      { id: 'a', name: 'a', parentId: 'b', rest: transform },
      { id: 'b', name: 'b', parentId: 'a', rest: transform },
      { id: 'b', name: 'c', parentId: 'missing', rest: transform },
    ] }
    const codes = validateSkeleton(input).map((diagnostic) => diagnostic.code)
    expect(codes).toContain('duplicate_id')
    expect(codes).toContain('missing_parent')
    expect(codes).toContain('cycle')
  })
})
