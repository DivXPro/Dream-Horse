import { expect, test } from 'vitest'
import {
  buildSelectionPrompt,
  DEFAULT_SELECTION_INSTRUCTION,
  MAX_PREVIEW_CHARS,
  MAX_SELECTION_REFS,
} from './selection-prompt.js'

const snapshot = {
  blockId: 'b1',
  blockType: 'dialogue',
  from: 3,
  to: 9,
  text: '这一句台词',
  rect: { left: 0, top: 0, width: 1, height: 1 },
  wholeBlock: false,
  crossBlock: false,
  anchors: [{ blockId: 'b1', from: 3, to: 9 }],
}

test('forwards every anchor of a cross-block selection', () => {
  const request = buildSelectionPrompt(
    {
      ...snapshot,
      crossBlock: true,
      anchors: [
        { blockId: 'b1', from: 0, to: 4 },
        { blockId: 'b2', from: 0, to: 6 },
        { blockId: 'b3', from: 0, to: 2 },
      ],
    },
    'ep1',
    '把这段收紧',
  )
  expect(request.data?.['selection']).toMatchObject({
    anchors: [
      { blockId: 'b1', from: 0, to: 4 },
      { blockId: 'b2', from: 0, to: 6 },
      { blockId: 'b3', from: 0, to: 2 },
    ],
  })
})

test('caps anchors and truncates the preview instead of dropping them', () => {
  const anchors = Array.from({ length: 12 }, (_, index) => ({
    blockId: `b${index}`,
    from: 0,
    to: 2,
  }))
  const request = buildSelectionPrompt(
    { ...snapshot, crossBlock: true, anchors, text: '甲'.repeat(MAX_PREVIEW_CHARS + 500) },
    'ep1',
    '收紧',
  )
  const reference = request.data?.['selection'] as { anchors: unknown[]; preview: string }
  expect(reference.anchors).toHaveLength(MAX_SELECTION_REFS)
  expect(reference.preview).toHaveLength(MAX_PREVIEW_CHARS)
})

test('carries block anchors, the block type and a preview of the selected text', () => {
  const request = buildSelectionPrompt(snapshot, 'ep1', '让这句话更像中年人说')
  expect(request.text).toContain('让这句话更像中年人说')
  // 正文只有指令:原文由服务端从 `data-selection` 注入成锚点行,不在消息里
  // 再抄一遍(否则用户消息里会多出一段不是他说的话)。
  expect(request.text).not.toContain('这一句台词')
  expect(request.text).not.toContain('选中内容')
  const reference = request.data?.['selection'] as { preview: string }
  expect(reference.preview).toBe('这一句台词')
  expect(request.data?.['selection']).toEqual({
    episodeId: 'ep1',
    blockType: 'dialogue',
    preview: '这一句台词',
    anchors: [{ blockId: 'b1', from: 3, to: 9 }],
  })
})

test('falls back to a default instruction when the user typed nothing', () => {
  const request = buildSelectionPrompt(
    { ...snapshot, blockId: 'b1', blockType: 'action', from: 0, to: 2, text: '她跑', wholeBlock: true, anchors: [{ blockId: 'b1', from: 0, to: 2 }] },
    'ep1',
    '   ',
  )
  expect(request.text.startsWith(DEFAULT_SELECTION_INSTRUCTION)).toBe(true)
  expect(request.data?.['selection']).toMatchObject({ anchors: [{ blockId: 'b1', from: 0, to: 2 }] })
})

test('trims the instruction the user did type', () => {
  const request = buildSelectionPrompt(snapshot, 'ep1', '  收一点  ')
  expect(request.text.startsWith('收一点')).toBe(true)
  expect(request.text).not.toContain('  收一点')
})
