import { expect, test } from 'vitest'
import { runOcrChain } from '@dreamloom/agent-runtime/agent/attachments/ocr/chain'
import type { OcrEngine, OcrPage } from '@dreamloom/agent-runtime/agent/attachments/ocr/types'

const pages: OcrPage[] = [
  { pageNumber: 1, png: Buffer.from('a') },
  { pageNumber: 2, png: Buffer.from('b') },
  { pageNumber: 3, png: Buffer.from('c') },
]

function engine(id: OcrEngine['id'], results: (string | null)[]): OcrEngine & { calls: number } {
  const e = {
    id,
    calls: 0,
    async recognize(input: OcrPage[]) {
      e.calls += 1
      return input.map((page) => results[page.pageNumber - 1] ?? null)
    },
  }
  return e
}

test('uses the first engine and never calls the second when it succeeds', async () => {
  const first = engine('vision', ['一', '二', '三'])
  const second = engine('tesseract', ['x', 'y', 'z'])
  const result = await runOcrChain([first, second], pages)
  expect([...result.texts.entries()]).toEqual([[1, '一'], [2, '二'], [3, '三']])
  expect(result.failedPages).toEqual([])
  expect(second.calls).toBe(0)
})

test('falls through per page and keeps the successful engine results', async () => {
  const first = engine('vision', ['一', null, '三'])
  const second = engine('tesseract', ['x', '二', 'z'])
  const result = await runOcrChain([first, second], pages)
  expect(result.texts.get(1)).toBe('一')
  expect(result.texts.get(2)).toBe('二')
  expect(result.texts.get(3)).toBe('三')
  expect(result.failedPages).toEqual([])
})

test('records pages no engine could read', async () => {
  const first = engine('vision', [null, null, null])
  const second = engine('tesseract', ['x', null, 'z'])
  const result = await runOcrChain([first, second], pages)
  expect(result.failedPages).toEqual([2])
})

test('continues the chain when an engine throws (process missing)', async () => {
  const broken: OcrEngine = { id: 'vision', async recognize() { throw new Error('spawn ENOENT') } }
  const second = engine('tesseract', ['x', 'y', 'z'])
  const result = await runOcrChain([broken, second], pages)
  expect(result.failedPages).toEqual([])
  expect(result.texts.get(1)).toBe('x')
})

test('throws OcrEngineUnavailableError when no engine produced any page', async () => {
  const first = engine('vision', [null, null, null])
  const second = engine('tesseract', [null, null, null])
  await expect(runOcrChain([first, second], pages)).rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
})

test('throws OcrEngineUnavailableError for an empty engine list', async () => {
  await expect(runOcrChain([], pages)).rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
})

test('stops before calling engines once the deadline has passed', async () => {
  const first = engine('vision', ['一', '二', '三'])
  await expect(runOcrChain([first], pages, { deadline: Date.now() - 1 }))
    .rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
  expect(first.calls).toBe(0)
})
