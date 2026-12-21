import { describe, expect, test } from 'vitest'
import { noteKind } from './planner-note.js'

describe('noteKind', () => {
  test.each([
    ['(规划降级:未配置 Agent LLM)', 'degraded'],
    ['(planning fallback: Agent LLM not configured)', 'degraded'],
    ['缺少参考图:角色「林萧」', 'missing-ref'],
    ['missing reference images: Character "Lin Xiao"', 'missing-ref'],
    ['provider fake 不支持参考图', 'no-ref-support'],
    ['provider fake does not support reference images', 'no-ref-support'],
    ['缺少参考图:已跳过 2 个失效素材', 'stale-asset'],
    ['missing reference images: skipped 2 stale assets', 'stale-asset'],
  ])('recognizes %s as %s', (note, expected) => {
    expect(noteKind(note)).toBe(expected)
  })

  test('ignores unrelated notes and missing notes', () => {
    expect(noteKind('Character "Lin Xiao" selected')).toBeUndefined()
    expect(noteKind(undefined)).toBeUndefined()
  })
})
