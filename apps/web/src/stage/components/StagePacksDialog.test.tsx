import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { StagePacksDialog } from './StagePacksDialog.js'

test('installs only selected categories into the global library', async () => {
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
  render(<StagePacksDialog open onOpenChange={() => {}} fetchFn={fetchFn} />)
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(await within(dialog).findByRole('checkbox', { name: /走路/ }))
  fireEvent.click(within(dialog).getByRole('button', { name: '下载所选内容' }))
  await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
    expect.stringContaining('/api/stage-packs/mixamo/1.0.0/walk'),
    expect.objectContaining({ method: 'POST' }),
  ))
  expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

test('installs every missing category of a pose pack without category selection', async () => {
  const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method === 'POST') return new Response(null, { status: 204 })
    return Response.json({ packs: [{
      id: 'poses', version: '1.0.0', name: '姿势包', kind: 'pose',
      categories: [
        { id: 'standing', name: '站姿', size: 1024, count: 3, installed: true },
        { id: 'sitting', name: '坐姿', size: 2048, count: 4, installed: false },
        { id: 'gestures', name: '手势', size: 2048, count: 4, installed: false },
      ],
    }] })
  })
  render(<StagePacksDialog open onOpenChange={() => {}} fetchFn={fetchFn} packId="poses" packVersion="1.0.0" />)
  const dialog = within(await screen.findByRole('dialog'))
  expect(await dialog.findByText('姿势包')).toBeInTheDocument()
  expect(dialog.queryByRole('checkbox', { name: /坐姿|手势/ })).not.toBeInTheDocument()
  fireEvent.click(dialog.getByRole('button', { name: '下载完整素材包' }))
  await waitFor(() => expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2))
  expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/poses/1.0.0/sitting'), expect.objectContaining({ method: 'POST' }))
  expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/poses/1.0.0/gestures'), expect.objectContaining({ method: 'POST' }))
  expect(await dialog.findByText('已下载')).toBeInTheDocument()
})

test('retries a partially downloaded pose pack without downloading completed categories again', async () => {
  let fail = true
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    if (init?.method === 'POST') {
      if (String(input).endsWith('/second') && fail) {
        fail = false
        return new Response('failed', { status: 500 })
      }
      return new Response(null, { status: 204 })
    }
    return Response.json({ packs: [{
      id: 'poses', version: '1.0.0', name: '姿势包', kind: 'pose',
      categories: [
        { id: 'first', name: '一', size: 1024, count: 1, installed: false },
        { id: 'second', name: '二', size: 1024, count: 1, installed: false },
      ],
    }] })
  })
  render(<StagePacksDialog open onOpenChange={() => {}} fetchFn={fetchFn} packId="poses" />)
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(await dialog.findByRole('button', { name: '下载完整素材包' }))
  await dialog.findByRole('alert')
  fireEvent.click(dialog.getByRole('button', { name: '下载完整素材包' }))
  expect(await dialog.findByText('已下载')).toBeInTheDocument()
  const posts = fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST').map(([input]) => String(input))
  expect(posts.filter((url) => url.endsWith('/first'))).toHaveLength(1)
  expect(posts.filter((url) => url.endsWith('/second'))).toHaveLength(2)
})

test('only offers model packs in the model library and installs the chosen category', async () => {
  const category = { id: 'props', name: '道具', size: 1024, count: 2, installed: false }
  const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method === 'POST') return new Response(null, { status: 204 })
    return Response.json({ packs: [
      { id: 'models', version: '1.0.0', name: '家具模型', kind: 'model', categories: [category] },
      { id: 'poses', version: '1.0.0', name: '身体姿势', kind: 'pose', categories: [category] },
    ] })
  })
  render(<StagePacksDialog open kind="model" onOpenChange={() => {}} fetchFn={fetchFn} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: /道具/ }))
  expect(screen.queryByText(/身体姿势/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '下载所选内容' }))
  await screen.findByText('已下载')
  expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/api/stage-packs/models/1.0.0/props'), { method: 'POST' })
})
