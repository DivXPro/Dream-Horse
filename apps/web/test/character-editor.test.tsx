import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'
import type { CharacterLookClient, CharacterLookDto } from '../src/entities/looks.js'
import { CharacterEditorDialog } from '../src/components/CharacterEditorDialog.js'
import { createTestRuntime } from './helpers.js'

function look(id: string, name: string, isDefault = false): CharacterLookDto {
  return {
    id,
    dramaId: 'dreamloom',
    characterId: 'character_001',
    name,
    stylingNote: id === 'look_night' ? '玄色窄袖，腰牌反扣' : '黑红官帽，腰悬铜牌',
    isDefault,
    assets: [{ assetId: `asset_${id}`, role: 'reference', sortOrder: 0 }],
    createdAt: id === 'look_night' ? 2 : 1,
    updatedAt: 1,
  }
}

function makeClient(initial: CharacterLookDto[] = [look('look_default_character_001', '官服巡街', true), look('look_night', '夜行黑衣')]) {
  let looks = structuredClone(initial)
  const list = vi.fn(async () => structuredClone(looks))
  const upsert = vi.fn(async (_characterId: string, next: CharacterLookDto) => {
    const saved = { ...structuredClone(next), dramaId: 'dreamloom', updatedAt: Date.now() }
    looks = [...looks.filter((item) => item.id !== next.id), saved]
      .sort((left, right) => left.createdAt - right.createdAt)
    return structuredClone(saved)
  })
  const remove = vi.fn(async (_characterId: string, lookId: string) => {
    looks = looks.filter((item) => item.id !== lookId)
  })
  const client: CharacterLookClient = { list, upsert, delete: remove }
  return { client, list, upsert, remove }
}

function renderEditor(client: CharacterLookClient, imageFetch?: typeof fetch) {
  const runtime: AppRuntime = {
    ...createTestRuntime(),
    ...(imageFetch ? { imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn: imageFetch } } : {}),
  }
  const onOpenChange = vi.fn()
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CharacterEditorDialog
        entityId="character_001"
        open
        onOpenChange={onOpenChange}
        lookClient={client}
      />
    </AppRuntimeContext.Provider>,
  )
  return { runtime, onOpenChange }
}

test('character and look text stay inline while one save commits both', async () => {
  const { client, upsert } = makeClient()
  const { runtime, onOpenChange } = renderEditor(client)
  const editor = await screen.findByTestId('character-editor-dialog')

  fireEvent.change(within(editor).getByLabelText('人物小传'), { target: { value: '新的小传内容' } })
  fireEvent.change(within(editor).getByLabelText('形象描述'), { target: { value: '清瘦，蓄短须' } })
  fireEvent.change(within(editor).getByLabelText('套装名称'), { target: { value: '巡街官服' } })
  fireEvent.change(within(editor).getByLabelText('服化道描述'), { target: { value: '旧官帽，磨白袖口' } })
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  fireEvent.click(within(editor).getByRole('button', { name: '保存' }))

  await waitFor(() => expect(upsert).toHaveBeenCalled())
  expect(upsert.mock.calls[0]?.[1]).toMatchObject({
    id: 'look_default_character_001', name: '巡街官服', stylingNote: '旧官帽，磨白袖口',
  })
  expect(runtime.entityStore.getCharacter('character_001')).toMatchObject({
    bio: '新的小传内容', appearance: '清瘦，蓄短须',
    stylingNote: '旧官帽，磨白袖口', stylingAssetId: 'asset_look_default_character_001',
  })
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('switching looks replaces only look content, and new look needs no editor popup', async () => {
  const { client, upsert } = makeClient()
  renderEditor(client)
  const editor = await screen.findByTestId('character-editor-dialog')
  await within(editor).findByDisplayValue('官服巡街')
  fireEvent.click(within(editor).getByRole('button', { name: '切换套装 夜行黑衣' }))
  expect(within(editor).getByLabelText('套装名称')).toHaveValue('夜行黑衣')
  expect(within(editor).getByLabelText('服化道描述')).toHaveValue('玄色窄袖，腰牌反扣')
  expect(within(editor).getByLabelText('角色名称')).toHaveValue('林萧')

  fireEvent.click(within(editor).getByRole('button', { name: '新建套装' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(within(editor).getByLabelText('套装名称')).toHaveValue('新套装')
  expect(within(editor).getByLabelText('服化道描述')).toHaveValue('')
  fireEvent.change(within(editor).getByLabelText('套装名称'), { target: { value: '雨夜便装' } })
  fireEvent.click(within(editor).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(upsert).toHaveBeenCalledWith('character_001', expect.objectContaining({
    name: '雨夜便装', assets: [], isDefault: false,
  })))
})

test('deleting a look confirms once and disables deletion of the last look', async () => {
  const { client, remove } = makeClient()
  renderEditor(client)
  const editor = await screen.findByTestId('character-editor-dialog')
  fireEvent.click(within(editor).getByRole('button', { name: '删除当前套装' }))
  const confirmation = await screen.findByRole('alertdialog')
  fireEvent.click(within(confirmation).getByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(remove).toHaveBeenCalledWith('character_001', 'look_default_character_001'))
  await within(editor).findByDisplayValue('夜行黑衣')
  expect(within(editor).getByRole('button', { name: '删除当前套装' })).toBeDisabled()
})

test('deleting the default look saves the promoted look to the character', async () => {
  const { client, upsert } = makeClient()
  const { runtime } = renderEditor(client)
  const editor = await screen.findByTestId('character-editor-dialog')
  fireEvent.click(within(editor).getByRole('button', { name: '删除当前套装' }))
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '确认删除' }))
  await within(editor).findByDisplayValue('夜行黑衣')
  fireEvent.click(within(editor).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(upsert).toHaveBeenCalledWith('character_001', expect.objectContaining({
    id: 'look_night', isDefault: true,
  })))
  expect(runtime.entityStore.getCharacter('character_001')).toMatchObject({
    stylingNote: '玄色窄袖，腰牌反扣', stylingAssetId: 'asset_look_night',
  })
})

test('front image generation binds the selected non-default look', async () => {
  const posted: Record<string, unknown>[] = []
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/image-gen/providers')) {
      return new Response(JSON.stringify({ providers: [{ id: 'mock', capabilities: { maxReferences: 4 } }], defaultProvider: 'mock' }))
    }
    if (url.includes('/image-gen/agent-jobs') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(request)
      return new Response(JSON.stringify({ job: { id: 'job_look', dramaId: 'dreamloom', provider: 'mock', model: null, status: 'running', request, assetIds: null, error: null, createdAt: 1, updatedAt: 1 } }))
    }
    return new Response(JSON.stringify({ jobs: [] }))
  }) as unknown as typeof fetch
  const { client } = makeClient()
  const { runtime } = renderEditor(client, fetchFn)
  const character = runtime.entityStore.getCharacter('character_001')!
  act(() => runtime.entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_avatar' }))
  const editor = await screen.findByTestId('character-editor-dialog')
  await within(editor).findByDisplayValue('官服巡街')
  fireEvent.click(within(editor).getByRole('button', { name: '切换套装 夜行黑衣' }))
  fireEvent.click(within(editor).getByRole('button', { name: '重新生成' }))
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({
    referenceAssetIds: ['asset_avatar'],
    binding: {
      entity: 'character', entityId: 'character_001', field: 'stylingAssetId', lookId: 'look_night',
    },
  })
})

test('uploaded and deleted images update only the current look', async () => {
  const { client, upsert } = makeClient()
  renderEditor(client)
  const editor = await screen.findByTestId('character-editor-dialog')
  await within(editor).findByDisplayValue('官服巡街')
  fireEvent.click(within(editor).getByRole('button', { name: '切换套装 夜行黑衣' }))
  fireEvent.change(within(editor).getByTestId('character-front-upload'), {
    target: { files: [new File(['image'], 'night.png', { type: 'image/png' })] },
  })
  await waitFor(() => expect(within(editor).getByRole('img', { name: '夜行黑衣正面原图' })).toHaveAttribute('src', '/api/assets/asset_test'))
  await act(async () => { await client.upsert('character_001', { ...look('look_night', '夜行黑衣'), assets: [{ assetId: 'asset_test', role: 'reference', sortOrder: 0 }] }) })
  fireEvent.click(within(editor).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(upsert).toHaveBeenCalledTimes(3))
  const savedNight = upsert.mock.calls.filter((call) => call[1].id === 'look_night').at(-1)?.[1]
  expect(savedNight?.assets).toEqual([{ assetId: 'asset_test', role: 'reference', sortOrder: 0 }])
  const savedDefault = upsert.mock.calls.find((call) => call[1].id === 'look_default_character_001')?.[1]
  expect(savedDefault?.assets).toEqual([{ assetId: 'asset_look_default_character_001', role: 'reference', sortOrder: 0 }])
})
