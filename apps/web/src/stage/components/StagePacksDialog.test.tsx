import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { StagePacksDialog } from './StagePacksDialog.js'

test('installs only selected categories in the current drama', async () => {
  const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method === 'POST') return new Response(null, { status: 204 })
    return Response.json({ packs: [{
      id: 'mixamo', version: '1.0.0', name: 'Mixamo 动作', kind: 'animation',
      categories: [
        { id: 'walk', name: '走路', size: 1024, count: 3, installed: false },
        { id: 'dance', name: '舞蹈', size: 2048, count: 4, installed: false },
      ],
    }] })
  })
  render(<StagePacksDialog open onOpenChange={() => {}} dramaId="drama1" fetchFn={fetchFn} />)
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(await within(dialog).findByRole('checkbox', { name: /走路/ }))
  fireEvent.click(within(dialog).getByRole('button', { name: '下载所选分类' }))
  await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
    expect.stringContaining('/api/dramas/drama1/stage-packs/mixamo/1.0.0/walk'),
    expect.objectContaining({ method: 'POST' }),
  ))
  expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})
