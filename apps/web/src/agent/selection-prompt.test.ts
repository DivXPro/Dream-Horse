import { expect, test } from 'vitest'
import { buildSelectionPrompt, DEFAULT_SELECTION_INSTRUCTION } from './selection-prompt.js'

const snapshot = {
  blockId: 'b1',
  blockType: 'dialogue',
  from: 3,
  to: 9,
  text: '这一句台词',
  rect: { left: 0, top: 0, width: 1, height: 1 },
  wholeBlock: false,
  crossBlock: false,
}

test('carries block anchors and a preview of the selected text', () => {
  const request = buildSelectionPrompt(snapshot, 'ep1', '让这句话更像中年人说')
  expect(request.text).toContain('让这句话更像中年人说')
  // The quoted selection rides in the text too: the model sees it even if the
  // structured part is ignored.
  expect(request.text).toContain('这一句台词')
  expect(request.data?.['selection']).toEqual({
    episodeId: 'ep1',
    preview: '这一句台词',
    anchors: [{ blockId: 'b1', from: 3, to: 9 }],
  })
})

test('falls back to a default instruction when the user typed nothing', () => {
  const request = buildSelectionPrompt(
    { ...snapshot, blockId: 'b1', blockType: 'action', from: 0, to: 2, text: '她跑', wholeBlock: true },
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
