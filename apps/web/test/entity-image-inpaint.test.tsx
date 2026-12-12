import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { updateCharacterLook } from '../src/entities/character-look.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { CharactersView } from '../src/views/CharactersView.js'
import { PropsView } from '../src/views/PropsView.js'
import { SetsView } from '../src/views/SetsView.js'
import { createTestRuntime } from './helpers.js'

function renderResource(View: typeof CharactersView, mask = true, maxReferences = 1, catalog?: unknown) {
  const runtime = createTestRuntime()
  const character = runtime.entityStore.getCharacter('character_001')!
  runtime.entityStore.upsertCharacter(updateCharacterLook(
    updateCharacterLook({ ...character, avatarAssetId: 'avatar' }, { asset: { role: 'reference', assetId: 'styling' } }),
    { asset: { role: 'three_view', assetId: 'three' } },
  ))
  runtime.entityStore.upsertSet({
    ...runtime.entityStore.getSet('set_001')!, imageAssetId: 'scout', topViewAssetId: 'top', multiViewAssetId: 'multi',
  })
  runtime.entityStore.upsertProp({ ...runtime.entityStore.getProp('prop_001')!, imageAssetId: 'prop' })
  const submit = vi.fn()
  runtime.imageGen = {
    baseUrl: '/api', dramaId: runtime.dramaId,
    fetchFn: async (url, init) => {
      if (String(url).endsWith('/providers')) {
        return Response.json(catalog ?? {
          providers: [{ id: 'test', capabilities: { modes: ['edit'], maxReferences, supports: { mask } } }],
          defaultProvider: 'test',
        })
      }
      if (init?.method !== 'POST') return Response.json({ jobs: [] })
      const request = JSON.parse(String(init.body))
      submit(String(url), request)
      return Response.json({ job: {
        id: 'imgjob-edit', dramaId: runtime.dramaId, provider: 'test', model: null, request,
        status: 'succeeded', assetIds: ['edited'], error: null, createdAt: 1, updatedAt: 2,
      } })
    },
  }
  render(<AppRuntimeContext.Provider value={runtime}><View /></AppRuntimeContext.Provider>)
  return { runtime, submit }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mockObjectUrls() {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(file: Blob) { return `blob:${(file as File).name}` }
    static revokeObjectURL() {}
  })
}

async function selectLocalReferences(editor: HTMLElement, files: File[]) {
  fireEvent.click(within(editor).getByRole('button', { name: '添加参考图' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '直接上传附件' }))
  expect(screen.queryByRole('dialog', { name: '添加参考图' })).not.toBeInTheDocument()
  fireEvent.change(within(editor).getByLabelText('选择本地图片', { selector: 'input' }), { target: { files } })
}

const views = { character: CharactersView, set: SetsView, prop: PropsView }
test.each([
  ['角色形象图', 'character', 'character_001', [], 'avatar', 'character_avatar', 'avatarAssetId', undefined],
  ['角色定妆照', 'character', 'character_001', ['服化道'], 'three', 'character_styling', 'lookAsset', 'three_view'],
  ['堪景图', 'set', 'set_001', ['multi-view-main-set_001'], 'scout', 'set_image', 'imageAssetId', undefined],
  ['俯视图', 'set', 'set_001', ['top-view-derived-set_001'], 'top', 'set_image', 'topViewAssetId', undefined],
  ['多视角图', 'set', 'set_001', ['multi-view-derived-set_001'], 'multi', 'set_image', 'multiViewAssetId', undefined],
  ['道具设定图', 'prop', 'prop_001', [], 'prop', 'prop_image', 'imageAssetId', undefined],
] as const)('局部重绘提交当前的%s', async (_label, entity, entityId, tabs, assetId, targetAssetType, field, lookAssetRole) => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const { submit } = renderResource(views[entity])
  const card = within(screen.getByTestId(`entity-card-${entityId}`))
  for (const tab of tabs) {
    fireEvent.click(card.queryByTestId(tab) ?? card.getByRole('tab', { name: tab }))
  }
  fireEvent.click(card.getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))
  fireEvent.click(action)
  const editor = await screen.findByRole('dialog', { name: '局部重绘' })
  expect(within(editor).getByRole('img')).toHaveAttribute('src', `/api/assets/${assetId}`)
  fireEvent.change(within(editor).getByRole('textbox', { name: '局部重绘提示词' }), { target: { value: '  调整指定区域的颜色  ' } })
  fireEvent.click(within(editor).getByRole('button', { name: '应用局部重绘' }))

  await waitFor(() => expect(editor).not.toBeInTheDocument())
  expect(submit).toHaveBeenCalledExactlyOnceWith('/api/dramas/dreamloom/image-gen/jobs', expect.objectContaining({
    mode: 'edit', prompt: '调整指定区域的颜色', targetAssetType, referenceAssetIds: [assetId],
    refId: lookAssetRole ? 'character_001:styling' : entityId,
    binding: { entity, entityId, field, expectedAssetId: assetId, ...(lookAssetRole ? { lookAssetRole } : {}) },
  }))
})

test('mouse close does not return focus to the card action', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const user = userEvent.setup()
  renderResource(PropsView)
  const card = within(screen.getByTestId('entity-card-prop_001'))
  fireEvent.click(card.getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))

  await user.click(action)
  const editor = await screen.findByRole('dialog', { name: '局部重绘' })
  expect(action).not.toHaveFocus()

  await user.click(within(editor).getByRole('button', { name: '退出局部重绘' }))
  await waitFor(() => expect(editor).not.toBeInTheDocument())
  expect(action).not.toHaveFocus()
})

test('keyboard close returns focus to the card action', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const user = userEvent.setup()
  renderResource(PropsView)
  const card = within(screen.getByTestId('entity-card-prop_001'))
  fireEvent.click(card.getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))

  act(() => action.focus())
  await user.keyboard('{Enter}')
  const editor = await screen.findByRole('dialog', { name: '局部重绘' })
  expect(action).not.toHaveFocus()

  await user.keyboard('{Escape}')
  await waitFor(() => expect(editor).not.toBeInTheDocument())
  expect(card.getByRole('button', { name: '操作' })).toHaveFocus()
})

test('图片模型不支持蒙版时，道具卡片的重绘按钮不可用', async () => {
  renderResource(PropsView, false)
  const card = within(screen.getByTestId('entity-card-prop_001'))
  fireEvent.click(card.getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  expect(action).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(action)
  expect(screen.queryByRole('dialog', { name: '局部重绘' })).not.toBeInTheDocument()
})

test('道具卡片按其配置的模型判断是否支持局部重绘', async () => {
  renderResource(PropsView, true, 1, {
    defaultProvider: 'general',
    modelDefaults: { edit: { provider: 'props', model: 'mask-editor' } },
    providers: [
      { id: 'general', capabilities: { modes: ['text_to_image'], maxReferences: 0, supports: { mask: false } } },
      { id: 'props', capabilities: { modes: ['edit'], maxReferences: 1, supports: { mask: true } } },
    ],
  })
  fireEvent.click(within(screen.getByTestId('entity-card-prop_001')).getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))
})

const cardModels = {
  defaultProvider: 'test',
  providers: [{
    id: 'test', defaultModel: 'multi',
    capabilities: { modes: ['text_to_image', 'image_to_image', 'edit'], maxReferences: 4, supports: { mask: true } },
    models: [
      { id: 'multi', label: '多图模型' },
      {
        id: 'single', label: '单图模型',
        capabilities: { modes: ['image_to_image', 'edit'], maxReferences: 1, supports: { mask: false } },
      },
    ],
  }],
}

test.each([
  ['人物', CharactersView, 'character_001', 'avatar'],
  ['布景', SetsView, 'set_001', 'scout'],
  ['道具', PropsView, 'prop_001', 'prop'],
] as const)('%s卡片的高级生成提交描述、多张参考图与模型', async (_label, View, entityId, kind) => {
  mockObjectUrls()
  const { runtime, submit } = renderResource(View, true, 4, cardModels)
  vi.spyOn(runtime.assetStore, 'upload').mockImplementation(async (file) => ({ assetId: (file as File).name }))
  const card = within(screen.getByTestId(`entity-card-${entityId}`))
  if (kind === 'scout') {
    fireEvent.click(card.getByRole('tab', { name: '堪景图' }))
  }
  fireEvent.click(card.getByRole('button', { name: '操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '高级生成' }))
  const dialog = await screen.findByRole('dialog', { name: '高级生成' })
  const editor = within(dialog)
  expect(editor.getByRole('button', { name: '添加参考图' }).querySelectorAll('svg')).toHaveLength(1)
  const description = editor.getByRole('textbox', { name: '描述' })
  expect(description).toHaveAttribute('rows', '3')
  const generate = editor.getByRole('button', { name: '生成' })
  expect(generate.querySelector('svg')).toBeInTheDocument()
  fireEvent.change(description, { target: { value: ' 新画面描述 ' } })
  await selectLocalReferences(dialog, [
    new File(['first'], 'first.png', { type: 'image/png' }),
    new File(['second'], 'second.png', { type: 'image/png' }),
  ])
  fireEvent.click(editor.getByRole('combobox', { name: '选择模型' }))
  const search = await screen.findByRole('combobox', { name: '搜索模型' })
  fireEvent.change(search, { target: { value: '不存在的模型' } })
  expect(await screen.findByText('没有匹配的模型。')).toBeInTheDocument()
  fireEvent.change(search, { target: { value: 'single' } })
  expect(screen.queryByRole('option', { name: '多图模型' })).not.toBeInTheDocument()
  fireEvent.click(await screen.findByRole('option', { name: '单图模型' }))
  expect(generate).toBeDisabled()
  fireEvent.click(editor.getByRole('combobox', { name: '选择模型' }))
  expect(await screen.findByRole('option', { name: '单图模型' })).toHaveAttribute('aria-selected', 'true')
  fireEvent.click(await screen.findByRole('option', { name: '多图模型' }))
  fireEvent.click(generate)
  await waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith(
    '/api/dramas/dreamloom/image-gen/entity-image-jobs',
    expect.objectContaining({
      entityId, kind, description: '新画面描述', provider: 'test', model: 'multi',
      referenceAssetIds: expect.arrayContaining(['first.png', 'second.png']),
    }),
  ))
})

test('编辑图片按选中的模型提交，原图仍是首张参考', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const { submit } = renderResource(PropsView, true, 4, cardModels)
  fireEvent.click(within(screen.getByTestId('entity-card-prop_001')).getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))
  fireEvent.click(action)
  const editor = within(await screen.findByRole('dialog', { name: '局部重绘' }))
  fireEvent.click(editor.getByRole('combobox', { name: '选择模型' }))
  fireEvent.click(await screen.findByRole('option', { name: '单图模型' }))
  fireEvent.change(editor.getByRole('textbox', { name: '局部重绘提示词' }), { target: { value: '调整光照' } })
  fireEvent.click(editor.getByRole('button', { name: '应用局部重绘' }))
  await waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith(
    '/api/dramas/dreamloom/image-gen/jobs',
    expect.objectContaining({ mode: 'edit', provider: 'test', model: 'single', referenceAssetIds: ['prop'] }),
  ))
})

test('道具重绘保留原图和蒙版，按顺序附上未移除的参考图', async () => {
  const draws: string[] = []
  const context = {
    globalCompositeOperation: 'source-over',
    fillRect: () => draws.push(context.globalCompositeOperation),
    beginPath() {},
    arc() {},
    fill: () => draws.push(context.globalCompositeOperation),
  } as unknown as CanvasRenderingContext2D
  const blob = new Blob(['mask'], { type: 'image/png' })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return this.width === 800 ? context : null
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(blob))
  mockObjectUrls()
  const { runtime, submit } = renderResource(PropsView, true, 3)
  const upload = vi.spyOn(runtime.assetStore, 'upload').mockImplementation(async (file) => ({
    assetId: file instanceof File ? `uploaded_${file.name}` : 'uploaded_mask',
  }))

  fireEvent.click(within(screen.getByTestId('entity-card-prop_001')).getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))
  fireEvent.click(action)
  const editor = await screen.findByRole('dialog', { name: '局部重绘' })
  const first = new File(['color'], '色样.png', { type: 'image/png' })
  const removed = new File(['dial'], '旧表盘.jpg', { type: 'image/jpeg' })
  const last = new File(['dial'], '新表盘.webp', { type: 'image/webp' })
  const addReference = within(editor).getByRole('button', { name: '添加参考图' })
  expect(addReference.textContent).toBe('')
  expect(addReference.querySelectorAll('svg')).toHaveLength(1)
  expect(addReference.parentElement?.firstElementChild).toBe(addReference)
  expect(addReference.parentElement).toContainElement(within(editor).getByRole('slider', { name: '笔刷大小' }))
  await selectLocalReferences(editor, [first, removed, last])
  expect(await within(editor).findByRole('img', { name: first.name })).toHaveAttribute('src', `blob:${first.name}`)
  expect(within(editor).queryByRole('img', { name: last.name })).not.toBeInTheDocument()
  fireEvent.click(addReference)
  expect(await screen.findByRole('menuitem', { name: '直接上传附件' })).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(await screen.findByRole('menuitem', { name: '选择资源' }))
  const picker = within(await screen.findByRole('dialog', { name: '添加参考图' }))
  expect(picker.getByText('已选 0 / 0 张')).toBeInTheDocument()
  fireEvent.click(picker.getByRole('button', { name: '应用选择' }))
  expect(within(editor).getByRole('img', { name: first.name })).toBeInTheDocument()
  fireEvent.click(within(editor).getByRole('button', { name: '移除参考图「旧表盘.jpg」' }))
  await selectLocalReferences(editor, [last])
  expect(upload).not.toHaveBeenCalled()
  const source = within(editor).getByTestId('inpaint-source-image')
  Object.defineProperties(source, { naturalWidth: { value: 800 }, naturalHeight: { value: 500 } })
  fireEvent.load(source)
  const canvas = within(editor).getByTestId('inpaint-mask-canvas')
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 250))
  fireEvent.pointerDown(canvas, { clientX: 200, clientY: 125, button: 0, pointerId: 1 })
  fireEvent.pointerUp(canvas, { clientX: 200, clientY: 125, pointerId: 1 })
  fireEvent.change(within(editor).getByRole('textbox'), { target: { value: '调整表盘颜色' } })
  fireEvent.click(within(editor).getByRole('button', { name: '应用局部重绘' }))

  await waitFor(() => expect(editor).not.toBeInTheDocument())
  expect(draws).toEqual(['source-over', 'destination-out'])
  expect(upload).toHaveBeenCalledTimes(3)
  expect(upload).toHaveBeenCalledWith(first, 'production_image')
  expect(upload).toHaveBeenCalledWith(last, 'production_image')
  expect(upload).toHaveBeenCalledWith(blob, 'production_image')
  expect(submit).toHaveBeenCalledWith('/api/dramas/dreamloom/image-gen/jobs', expect.objectContaining({
    maskAssetId: 'uploaded_mask', size: { width: 800, height: 500 },
    referenceAssetIds: ['prop', 'uploaded_色样.png', 'uploaded_新表盘.webp'],
  }))
})

test('参考图部分上传失败后可重试，已上传的图片直接复用', async () => {
  mockObjectUrls()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const { runtime, submit } = renderResource(PropsView, true, 3)
  const first = new File(['color'], 'first.png', { type: 'image/png' })
  const second = new File(['shape'], 'second.png', { type: 'image/png' })
  const upload = vi.spyOn(runtime.assetStore, 'upload')
    .mockResolvedValueOnce({ assetId: 'first_asset' })
    .mockRejectedValueOnce(new Error('upload interrupted'))
    .mockResolvedValueOnce({ assetId: 'second_asset' })

  fireEvent.click(within(screen.getByTestId('entity-card-prop_001')).getByRole('button', { name: '操作' }))
  const action = await screen.findByRole('menuitem', { name: '局部重绘' })
  await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))
  fireEvent.click(action)
  const editor = await screen.findByRole('dialog', { name: '局部重绘' })
  await selectLocalReferences(editor, [first, second])
  const prompt = within(editor).getByRole('textbox', { name: '局部重绘提示词' })
  fireEvent.change(prompt, { target: { value: '按参考图调整表盘' } })
  const apply = within(editor).getByRole('button', { name: '应用局部重绘' })
  fireEvent.click(apply)

  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(apply).toBeEnabled())
  expect(submit).not.toHaveBeenCalled()
  expect(prompt).toHaveValue('按参考图调整表盘')
  fireEvent.click(apply)

  await waitFor(() => expect(editor).not.toBeInTheDocument())
  expect(upload.mock.calls.map(([file]) => file)).toEqual([first, second, second])
  expect(submit).toHaveBeenCalledExactlyOnceWith('/api/dramas/dreamloom/image-gen/jobs', expect.objectContaining({
    referenceAssetIds: ['prop', 'first_asset', 'second_asset'],
  }))
})
