import { expect, test, vi } from 'vitest'
import { renameWorkspace } from './api.js'

test('renameWorkspace sends PATCH and returns the updated summary', async () => {
  const workspace = { id: 'workspace 1', name: '新名称', createdAt: 7 }
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify(workspace), { status: 200 }))
  await expect(renameWorkspace('workspace 1', '新名称', fetchFn)).resolves.toEqual(workspace)
  expect(fetchFn).toHaveBeenCalledWith('/api/workspaces/workspace%201', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '新名称' }),
  })
})

test('renameWorkspace exposes the server error', async () => {
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: '名称无效' } }), { status: 400 }))
  await expect(renameWorkspace('w1', '', fetchFn)).rejects.toThrow('名称无效')
})
