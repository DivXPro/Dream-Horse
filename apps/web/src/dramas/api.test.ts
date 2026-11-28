import { expect, test, vi } from 'vitest'
import { createDrama, renameDrama } from './api.js'

test('createDrama sends the selected medium and primary language', async () => {
  const drama = { id: 'film_1', name: '雾中列车', medium: 'film', primaryLanguage: 'ja', createdAt: 9 }
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify(drama), { status: 201 }))

  await expect(createDrama('雾中列车', 'film', 'ja', undefined, fetchFn)).resolves.toEqual(drama)
  expect(fetchFn).toHaveBeenCalledWith('/api/dramas', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '雾中列车', medium: 'film', primaryLanguage: 'ja' }),
  })
})

test('renameDrama sends PATCH and returns the updated summary', async () => {
  const drama = { id: 'drama 1', name: '新名称', createdAt: 7 }
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify(drama), { status: 200 }))
  await expect(renameDrama('drama 1', '新名称', fetchFn)).resolves.toEqual(drama)
  expect(fetchFn).toHaveBeenCalledWith('/api/dramas/drama%201', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '新名称' }),
  })
})

test('renameDrama exposes the server error', async () => {
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: '名称无效' } }), { status: 400 }))
  await expect(renameDrama('w1', '', fetchFn)).rejects.toThrow('名称无效')
})
