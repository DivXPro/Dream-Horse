import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { appendBlocks, createEpisode, createHttpEntityStore, DEFAULT_CHARACTER_COLOR } from '@dreamloom/script-core'
import type { EntityStore } from '@dreamloom/script-core'
import { CharactersView } from '../src/views/CharactersView.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

/** 带 imageGen 客户端的 runtime，记录提交并返回一个 running 任务。 */
function renderCharactersWithImageGen(fetchFn: typeof fetch, entityStore?: EntityStore) {
  const runtime = {
    ...createTestRuntime(),
    ...(entityStore ? { entityStore } : {}),
    imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
  }
  return {
    runtime,
    ...render(
      <AppRuntimeContext.Provider value={runtime}>
        <CharactersView />
      </AppRuntimeContext.Provider>,
    ),
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function makeImageGenFetch(
  posted: Record<string, unknown>[],
  jobGate?: Promise<void>,
  initialJobs: Record<string, unknown>[] = [],
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/image-gen/providers')) {
      return jsonResponse({ providers: [], defaultProvider: null })
    }
    const isLookCommand = url.endsWith('/image-gen/character-look-jobs')
    if ((url.endsWith('/image-gen/agent-jobs') || isLookCommand) && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(body)
      await jobGate
      return jsonResponse({
        job: {
          id: 'job_1',
          dramaId: 'dreamloom',
          provider: 'mock',
          model: null,
          status: 'running',
          request: isLookCommand ? {
            refId: `${body.characterId}:styling`,
            targetAssetType: 'character_styling',
            mode: 'image_to_image',
            n: 1,
            options: {},
            prompt: body.kind === 'three_view' ? '三视图' : '单人正面定妆照',
            referenceAssetIds: ['asset_test'],
            size: { width: body.kind === 'three_view' ? 1536 : 1024, height: 1024 },
            binding: {
              entity: 'character',
              entityId: body.characterId,
              field: 'lookAsset',
              lookAssetRole: body.kind === 'three_view' ? 'three_view' : 'reference',
            },
          } : body,
          assetIds: null,
          error: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      })
    }
    if (url.includes('/image-gen/jobs')) return jsonResponse({ jobs: initialJobs })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
}

test('形象生图点击直接生成，等待时按钮禁用并显示三点呼吸', async () => {
  const posted: Record<string, unknown>[] = []
  renderCharactersWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('林萧')
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('button', { name: '生图' }))
  // 直接以角色形象提示词创建任务,没有任何弹窗。
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({
    prompt: '林萧的角色形象照',
    targetAssetType: 'character_avatar',
    refId: 'character_001',
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  const waiting = await within(card).findByRole('button', { name: '生成中', busy: true })
  expect(waiting).toBeDisabled()
  expect(waiting.querySelectorAll('.dl-gen-dots > span')).toHaveLength(3)
  expect(waiting.querySelector('svg')).toBeNull()
  fireEvent.click(waiting)
  expect(posted).toHaveLength(1)
})

test('服化道生图:有形象图后提交正面定妆照命令,不弹窗', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderCharactersWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('林萧')
  const card = screen.getByTestId('entity-card-character_001')
  // 先上传形象图(定妆照链以形象图为参考图)。
  fireEvent.change(screen.getByTestId('avatar-input-character_001'), {
    target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')?.avatarAssetId).toBe(
      'asset_test',
    )
  })
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  fireEvent.click(within(card).getByRole('button', { name: '生图' }))
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ characterId: 'character_001', kind: 'styling' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('定妆照命令等形象图的角色记录保存后才提交', async () => {
  const character = createTestRuntime().entityStore.getCharacter('character_001')!
  let finishWrite!: () => void
  const writeGate = new Promise<void>((resolve) => { finishWrite = resolve })
  const entityStore = createHttpEntityStore('/api', 'dreamloom', async (input, init) => {
    const path = String(input).split('/dreamloom/')[1]
    if (init?.method === 'PUT' && path === 'characters/character_001') {
      await writeGate
      return new Response(null, { status: 204 })
    }
    if (path === 'characters') return jsonResponse({ characters: [character] })
    return jsonResponse({ sets: [], props: [], relations: [], worldbuildingSettings: [] })
  })
  await entityStore.ready
  const posted: Record<string, unknown>[] = []
  renderCharactersWithImageGen(makeImageGenFetch(posted), entityStore)
  const card = await screen.findByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  try {
    await act(async () => {
      entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_new_portrait' })
    })
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: '生图' }))
    })
    expect(posted).toHaveLength(0)
  } finally {
    finishWrite()
  }
  await waitFor(() => expect(posted).toEqual([{ characterId: 'character_001', kind: 'styling' }]))
})

test('服化道定妆照与三视图 tabs 常驻但 hover 显现,三视图缺失时显示占位', async () => {
  const { runtime } = renderCharactersWithImageGen(makeImageGenFetch([]))
  await screen.findByText('林萧')
  const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
  act(() =>
    runtime.entityStore.upsertCharacter({
      ...linxiao,
      avatarAssetId: 'asset_test',
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [{ assetId: 'asset_styling', role: 'reference', sortOrder: 0 }] },
    }),
  )
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))

  const tablist = within(card).getByRole('tablist', { name: '林萧定妆照视图' })
  expect(tablist).toHaveClass('opacity-0', 'group-hover:opacity-100')
  expect(within(tablist).getByRole('tab', { name: '定妆照' })).toBeInTheDocument()
  expect(within(tablist).getByRole('tab', { name: '三视图' })).toBeInTheDocument()
  expect(await within(card).findByRole('img', { name: '林萧定妆照' })).toBeInTheDocument()

  fireEvent.click(within(card).getByTestId('look-view-threeView-character_001'))
  expect(within(card).queryByRole('img')).toBeNull()
  expect(within(card).getByText('三视图尚未生成')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: '生成三视图' })).toBeInTheDocument()

  fireEvent.click(within(card).getByTestId('look-view-styling-character_001'))
  expect(await within(card).findByRole('img', { name: '林萧定妆照' })).toBeInTheDocument()
})

test('服化道 hover 重抽按当前显示图切换目标:定妆照视图重抽定妆照', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderCharactersWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('林萧')
  const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
  act(() =>
    runtime.entityStore.upsertCharacter({
      ...linxiao,
      avatarAssetId: 'asset_test',
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [
        { assetId: 'asset_styling', role: 'reference', sortOrder: 0 },
        { assetId: 'asset_three_view', role: 'three_view', sortOrder: 1 },
      ] },
    }),
  )
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))

  // 三视图视图:hover 只给「重抽三视图」。
  await within(card).findByRole('img', { name: '林萧三视图' })
  expect(within(card).getByRole('button', { name: '重抽三视图' })).toBeInTheDocument()
  expect(within(card).queryByRole('button', { name: '重抽定妆照' })).toBeNull()

  // 切回定妆照:hover 只给「重抽定妆照」,点击走定妆照生成链。
  fireEvent.click(within(card).getByTestId('look-view-styling-character_001'))
  await within(card).findByRole('img', { name: '林萧定妆照' })
  expect(within(card).getByRole('button', { name: '重抽定妆照' })).toBeInTheDocument()
  expect(within(card).queryByRole('button', { name: '重抽三视图' })).toBeNull()
  fireEvent.click(within(card).getByRole('button', { name: '重抽定妆照' }))
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ characterId: 'character_001', kind: 'styling' })
})

test('服化道定妆照 hover 删除:清掉定妆照与配对三视图', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
  act(() =>
    runtime.entityStore.upsertCharacter({
      ...linxiao,
      avatarAssetId: 'asset_test',
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [
        { assetId: 'asset_styling', role: 'reference', sortOrder: 0 },
        { assetId: 'asset_three_view', role: 'three_view', sortOrder: 1 },
      ] },
    }),
  )
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  // 默认展示三视图;切回定妆照后 hover 删除只清定妆照(三视图一并清)。
  await within(card).findByRole('img', { name: '林萧三视图' })
  fireEvent.click(within(card).getByTestId('look-view-styling-character_001'))
  await within(card).findByRole('img', { name: '林萧定妆照' })
  fireEvent.click(within(card).getByTestId('delete-styling-character_001'))
  await waitFor(() => {
    const next = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(next?.look?.assets).toEqual([])
  })
  expect(await within(card).findByText('尚无定妆照')).toBeInTheDocument()
})

test.each(['定妆照', '三视图'])('服化道 %s 视图首次生成三视图直接提交', async (view) => {
  const posted: Record<string, unknown>[] = []
  let releaseJob!: () => void
  const jobGate = new Promise<void>((resolve) => { releaseJob = resolve })
  const { runtime } = renderCharactersWithImageGen(makeImageGenFetch(posted, jobGate))
  await screen.findByText('林萧')
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  // 无定妆照时无三视图操作。
  expect(within(card).queryByRole('button', { name: '生成三视图' })).toBeNull()
  // 上传定妆照(等价于先生成单人定妆照锁定造型)。
  fireEvent.change(screen.getByTestId('styling-input-character_001'), {
    target: { files: [new File(['x'], 'look.png', { type: 'image/png' })] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')?.look?.assets[0]?.assetId).toBe(
      'asset_test',
    )
  })
  fireEvent.click(within(card).getByRole('tab', { name: view }))
  try {
    fireEvent.click(within(card).getByRole('button', { name: '生成三视图' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(posted).toEqual([{ characterId: 'character_001', kind: 'three_view' }]))
  } finally {
    releaseJob()
  }
})

test('三视图任务失败后重试仍走三视图生成链，不覆盖单人定妆照', async () => {
  const posted: Record<string, unknown>[] = []
  const failedJob = {
    id: 'job_failed_three_view',
    dramaId: 'dreamloom',
    provider: 'mock',
    model: null,
    status: 'failed',
    request: {
      prompt: '林萧三视图定妆照',
      mode: 'image_to_image',
      targetAssetType: 'character_styling',
      refId: 'character_001:styling',
      referenceAssetIds: ['asset_styling'],
      size: { width: 1536, height: 1024 },
      n: 1,
      options: {},
      binding: {
        entity: 'character',
        entityId: 'character_001',
        field: 'stylingThreeViewAssetId',
      },
    },
    assetIds: null,
    error: { code: 'GENERATION_FAILED', message: '三视图生成失败' },
    createdAt: 1,
    updatedAt: 1,
  }
  const { runtime } = renderCharactersWithImageGen(
    makeImageGenFetch(posted, undefined, [failedJob]),
  )
  await screen.findByText('林萧')
  const character = runtime.entityStore.getCharacter('character_001')!
  act(() => {
    runtime.entityStore.upsertCharacter({
      ...character,
      avatarAssetId: 'asset_avatar',
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [{ assetId: 'asset_styling', role: 'reference', sortOrder: 0 }] },
    })
  })
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  const errorDialog = await screen.findByRole('alertdialog')
  expect(errorDialog).toHaveTextContent('三视图生成失败')
  fireEvent.click(within(errorDialog).getByRole('button', { name: '重试' }))

  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ characterId: 'character_001', kind: 'three_view' })
  expect(runtime.entityStore.getCharacter('character_001')?.look?.assets[0]?.assetId).toBe('asset_styling')
})

test('服化道配对:三视图与单人定妆照并存切换,删除定妆照时配对清除', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  // 构造配对:单人定妆照 + 三视图。
  const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
  act(() =>
    runtime.entityStore.upsertCharacter({
      ...linxiao,
      avatarAssetId: 'asset_test',
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [
        { assetId: 'asset_styling', role: 'reference', sortOrder: 0 },
        { assetId: 'asset_three_view', role: 'three_view', sortOrder: 1 },
      ] },
    }),
  )
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  // 默认展示三视图(刚派生出的图):任意源尺寸都等比覆盖容器,不留布局空白。
  const threeViewImage = await within(card).findByRole('img', { name: '林萧三视图' })
  expect(threeViewImage).toHaveAttribute('src', '/api/assets/asset_three_view')
  expect(threeViewImage).toHaveClass('h-full', 'w-full', 'object-cover')
  expect(threeViewImage).not.toHaveClass('w-auto')
  expect(threeViewImage).not.toHaveClass('max-w-none')
  // 全屏预览保持完整,不受缩略图裁切规则影响。
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  const preview = await screen.findByTestId('image-preview-overlay')
  const previewImage = within(preview).getByRole('img', { name: '林萧三视图' })
  expect(previewImage).toHaveClass('object-contain')
  expect(previewImage).not.toHaveClass('w-auto', 'max-w-none')
  fireEvent.click(within(preview).getByRole('button', { name: '关闭预览' }))
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
  fireEvent.click(within(card).getByTestId('look-view-styling-character_001'))
  expect(within(card).getByRole('img', { name: '林萧定妆照' })).toHaveAttribute(
    'src',
    '/api/assets/asset_styling',
  )
  expect(within(card).getByRole('img', { name: '林萧定妆照' })).toHaveClass(
    'h-full',
    'w-full',
    'object-cover',
  )
  fireEvent.click(within(card).getByTestId('look-view-threeView-character_001'))
  const threeViewThumb = await within(card).findByRole('img', { name: '林萧三视图' })
  expect(threeViewThumb).toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  const galleryOverlay = await screen.findByTestId('image-preview-overlay')
  expect(within(galleryOverlay).getByRole('img', { name: '林萧三视图' })).toBeInTheDocument()
  const next = within(galleryOverlay).getByRole('button', { name: '下一张图片' })
  const previous = within(galleryOverlay).getByRole('button', { name: '上一张图片' })
  expect(next).toBeDisabled()

  fireEvent.click(previous)
  expect(within(galleryOverlay).getByRole('img', { name: '林萧定妆照' })).toBeInTheDocument()
  fireEvent.click(previous)
  expect(within(galleryOverlay).getByRole('img', { name: '林萧' })).toBeInTheDocument()
  expect(previous).toBeDisabled()
  expect(within(galleryOverlay).getByRole('link', { name: '下载图片' })).toHaveAttribute(
    'href',
    '/api/assets/asset_test',
  )
  fireEvent.click(within(galleryOverlay).getByRole('button', { name: '关闭预览' }))
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
  // 删除定妆照:配对的三视图一并清除。
  fireEvent.click(within(card).getByRole('button', { name: '操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除林萧定妆照' }))
  await waitFor(() => {
    const next = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(next?.look?.assets).toEqual([])
  })
})

test('服化道三视图 hover 操作:重抽走生成链,删除只清三视图并退回定妆照视图', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderCharactersWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('林萧')
  const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
  act(() =>
    runtime.entityStore.upsertCharacter({
      ...linxiao,
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [
        { assetId: 'asset_styling', role: 'reference', sortOrder: 0 },
        { assetId: 'asset_three_view', role: 'three_view', sortOrder: 1 },
      ] },
    }),
  )
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  // 三视图视图:hover 浮层提供 重抽/删除。
  await within(card).findByRole('img', { name: '林萧三视图' })
  fireEvent.click(within(card).getByRole('button', { name: '删除三视图' }))
  await waitFor(() => {
    const next = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    // 只清三视图,单人定妆照保留。
    expect(next?.look?.assets).toEqual([{ assetId: 'asset_styling', role: 'reference', sortOrder: 0 }])
  })
  // 视图自动退回定妆照;hover 浮层变回「生成三视图」。
  expect(await within(card).findByRole('img', { name: '林萧定妆照' })).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: '生成三视图' })).toBeInTheDocument()
  // 重建三视图后,重抽走同一条生成链(以当前定妆照为参考图)。
  const current = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
  act(() =>
    runtime.entityStore.upsertCharacter({
      ...current,
      look: { ...current.look!, assets: [...current.look!.assets, { assetId: 'asset_three_view', role: 'three_view', sortOrder: 1 }] },
    }),
  )
  await within(card).findByRole('img', { name: '林萧三视图' })
  fireEvent.click(within(card).getByRole('button', { name: '重抽三视图' }))
  // 重抽同样需要二次确认,文案说明现有三视图会被替换。
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: '确认重抽' }),
  )
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ characterId: 'character_001', kind: 'three_view' })
})

test('总览展示角色卡片与统计徽章，新建角色保存后出现在列表', async () => {
  const { runtime, container } = renderWithRuntime(<CharactersView />)
  expect(await screen.findByText('林萧')).toBeInTheDocument()
  expect(screen.getByText('老周')).toBeInTheDocument()
  // 统计徽章(纯数字,单位由图标表达):林萧 2 场 2 句;无 cue 的老周 0 场 0 句。
  const linxiaoCard = screen.getByTestId('entity-card-character_001')
  expect(within(linxiaoCard).getAllByText('2')).toHaveLength(2)
  const laozhouCard = screen.getByTestId('entity-card-character_002')
  expect(within(laozhouCard).getAllByText('0')).toHaveLength(2)
  // 简介兜底文案
  expect(screen.getAllByText('暂无角色小传…').length).toBeGreaterThan(0)

  fireEvent.click(screen.getByRole('button', { name: '新建角色' }))
  await screen.findByTestId('entity-edit-drawer')
  // 新建时不应直接写入 store
  expect(runtime.entityStore.getCharacters()).toHaveLength(2)

  fireEvent.change(screen.getByLabelText('角色名称'), { target: { value: '新角色' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  // 保存后卡片数 +1
  expect(await screen.findByText('新角色')).toBeInTheDocument()
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(3)
  const characters = runtime.entityStore.getCharacters()
  expect(characters).toHaveLength(3)
  expect(characters[2]?.name).toBe('新角色')
})

test('上传头像走 assetStore.upload 并更新角色卡片图片', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'linxiao.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-character_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.avatarAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'character_avatar')
  const avatar = await screen.findByRole('img', { name: '林萧' })
  expect(avatar).toHaveAttribute('src', '/api/assets/asset_test')
  // 未上传的老周仍是渐变色占位，无 img。
  const laozhouCard = screen.getByTestId('entity-card-character_002')
  expect(within(laozhouCard).queryByRole('img')).not.toBeInTheDocument()
  expect(within(laozhouCard).getByRole('button', { name: '上传老周形象' })).toBeInTheDocument()
})

test('卡片形象图可全屏预览并关闭(与分镜卡片同一交互)', async () => {
  renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  const file = new File(['png-bytes'], 'linxiao.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-character_001'), {
    target: { files: [file] },
  })
  await screen.findByRole('img', { name: '林萧' })
  // hover 预览按钮(ImageArea 提供)→ 打开全屏 lightbox
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  expect(await screen.findByTestId('image-preview-overlay')).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: '林萧预览' })).toBeInTheDocument()
  // 关闭预览 → lightbox 卸载
  fireEvent.click(screen.getByRole('button', { name: '关闭预览' }))
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument())
})

test('服化道 tab 定妆照也可全屏预览', async () => {
  renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  const file = new File(['png-bytes'], 'look.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('styling-input-character_001'), {
    target: { files: [file] },
  })
  await within(card).findByRole('img', { name: '林萧定妆照' })
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  expect(await screen.findByTestId('image-preview-overlay')).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: '林萧定妆照预览' })).toBeInTheDocument()
})

test('卡片服化道 tab:生图与菜单并排,菜单可上传和删除定妆照', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')

  const card = screen.getByTestId('entity-card-character_001')
  // 默认「形象」tab:统计与上传形象;切到「服化道」显示描述输入框(placeholder 兜底)
  const lookTab = within(card).getByRole('tab', { name: '服化道' })
  fireEvent.click(lookTab)
  expect(within(card).getByPlaceholderText('描述妆造、服装、配饰、整体造型风格…')).toBeInTheDocument()
  expect(within(card).getByText('尚无定妆照')).toBeInTheDocument()
  // 服化道 tab 下不显示场/句统计
  expect(within(card).queryByText('2')).not.toBeInTheDocument()
  // 服化道 tab 只有图片操作:无「编辑」,「生图」为置灰占位
  expect(within(card).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
  const lookGenButton = within(card).getByRole('button', { name: '生图' })
  expect(lookGenButton).toBeDisabled()
  expect(lookGenButton).toHaveTextContent('生图')
  const lookRow = lookGenButton.parentElement!
  const menuButton = within(lookRow).getByRole('button', { name: '操作' })
  expect(menuButton).toHaveTextContent(/^$/)
  expect(menuButton.querySelector('svg')).not.toBeNull()
  expect(within(lookRow).getAllByRole('button')).toHaveLength(2)

  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const input = screen.getByTestId('styling-input-character_001')
  const pickFile = vi.spyOn(input, 'click').mockImplementation(() => {})
  fireEvent.click(menuButton)
  const emptyMenu = await screen.findByRole('menu')
  expect(within(emptyMenu).queryByRole('menuitem', { name: '删除林萧定妆照' })).not.toBeInTheDocument()
  fireEvent.click(within(emptyMenu).getByRole('menuitem', { name: '上传林萧定妆照' }))
  expect(pickFile).toHaveBeenCalledTimes(1)

  const file = new File(['png-bytes'], 'look.png', { type: 'image/png' })
  fireEvent.change(input, { target: { files: [file] } })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.look?.assets).toEqual([{ assetId: 'asset_test', role: 'reference', sortOrder: 0 }])
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'character_styling')
  // 定妆照立即出现在媒体区，已有图片时菜单提供删除。
  expect(await within(card).findByRole('img', { name: '林萧定妆照' })).toHaveAttribute(
    'src',
    '/api/assets/asset_test',
  )
  fireEvent.click(menuButton)
  const imageMenu = await screen.findByRole('menu')
  expect(within(imageMenu).getByRole('menuitem', { name: '上传林萧定妆照' })).toBeInTheDocument()
  expect(within(imageMenu).queryByRole('separator')).not.toBeInTheDocument()
  fireEvent.click(within(imageMenu).getByRole('menuitem', { name: '删除林萧定妆照' }))
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.look?.assets).toEqual([])
  })
  expect(within(card).getByText('尚无定妆照')).toBeInTheDocument()

  // 切回形象 tab 恢复统计与编辑
  fireEvent.click(within(card).getByRole('tab', { name: '形象' }))
  expect(within(card).getAllByText('2')).toHaveLength(2)
  expect(within(card).getByRole('button', { name: '编辑' })).toBeInTheDocument()
})

test('卡片服化道描述直接输入:停顿自动保存,清空后删除字段', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  const upsertSpy = vi.spyOn(runtime.entityStore, 'upsertCharacter')

  const card = screen.getByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  const noteInput = within(card).getByLabelText('服化道描述')
  expect(noteInput).toHaveValue('')

  // 输入后停顿(debounce)自动保存,无需任何保存按钮。
  fireEvent.change(noteInput, { target: { value: '青色长衫,袖口绣云纹' } })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.look?.stylingNote).toBe('青色长衫,袖口绣云纹')
  })
  expect(upsertSpy).toHaveBeenCalled()

  // 停顿期间的再次输入只触发一次最终保存。
  upsertSpy.mockClear()
  fireEvent.change(noteInput, { target: { value: '青色长衫,袖口绣云纹,腰悬玉佩' } })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.look?.stylingNote).toBe('青色长衫,袖口绣云纹,腰悬玉佩')
  })

  // 清空 → 字段删除(与抽屉保存语义一致)。
  fireEvent.change(noteInput, { target: { value: '' } })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.look?.stylingNote).toBeUndefined()
  })
})

test('服化道备注延迟保存时保留期间更新的角色资料和定妆照', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  const card = await screen.findByTestId('entity-card-character_001')
  fireEvent.click(within(card).getByRole('tab', { name: '服化道' }))
  const character = runtime.entityStore.getCharacter('character_001')!
  const assets = [{ assetId: 'asset_new_reference', role: 'reference' as const, sortOrder: 0 }]

  vi.useFakeTimers()
  try {
    fireEvent.change(within(card).getByLabelText('服化道描述'), { target: { value: '青色长衫' } })
    act(() => {
      runtime.entityStore.upsertCharacter({
        ...character,
        bio: '刚刚更新的角色简介',
        look: { id: 'look_new', name: '新造型', isDefault: true, assets },
      })
    })
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(runtime.entityStore.getCharacter(character.id)).toMatchObject({
      bio: '刚刚更新的角色简介',
      look: { id: 'look_new', name: '新造型', stylingNote: '青色长衫', assets },
    })
  } finally {
    vi.useRealTimers()
  }
})

test('关系图谱 tab 渲染图谱,编辑按钮打开编辑抽屉', async () => {
  renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  const graph = await screen.findByTestId('relation-graph')
  // 无关系时节点仍渲染。
  expect(within(graph).getByText('林萧')).toBeInTheDocument()
  expect(within(graph).getByText('老周')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('tab', { name: '总览' }))
  const card = await screen.findByTestId('entity-card-character_001')
  expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  expect(await screen.findByTestId('entity-edit-drawer')).toBeInTheDocument()
  expect(screen.getByLabelText('角色名称')).toHaveValue('林萧')
})

test('关系图谱节点卡:有形象图的角色显示形象图,无图角色显示颜色底', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  act(() => {
    const linxiao = runtime.entityStore.getCharacter('character_001' as never)!
    runtime.entityStore.upsertCharacter({ ...linxiao, avatarAssetId: 'asset_face' })
  })
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  const graph = await screen.findByTestId('relation-graph')

  // 林萧有形象图:节点卡渲染 image 指向资产地址。
  const withAvatar = within(graph).getByTestId('relation-node-character_001')
  expect(withAvatar.querySelector('image')?.getAttribute('href')).toBe('/api/assets/asset_face')
  // 老周无形象图:不渲染 image,保留颜色底。
  const withoutAvatar = within(graph).getByTestId('relation-node-character_002')
  expect(withoutAvatar.querySelector('image')).toBeNull()
})

test('关系图谱过滤孤儿关系；点击节点打开对应编辑抽屉', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  // 一条正常关系 + 一条孤儿关系（指向已删除/不存在的角色，不级联删除）
  act(() => {
    runtime.entityStore.upsertCharacterRelation({
      id: 'rel_ok',
      fromId: 'character_001',
      toId: 'character_002',
      label: '旧识',
      createdAt: 0,
    })
    runtime.entityStore.upsertCharacterRelation({
      id: 'rel_orphan',
      fromId: 'character_001',
      toId: 'character_ghost',
      label: '幽灵',
      createdAt: 0,
    })
  })
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  const graph = await screen.findByTestId('relation-graph')
  expect(within(graph).getByText('旧识')).toBeInTheDocument()
  expect(within(graph).queryByText('幽灵')).not.toBeInTheDocument()

  fireEvent.click(within(graph).getByText('老周'))
  expect(await screen.findByTestId('entity-edit-drawer')).toBeInTheDocument()
  expect(screen.getByLabelText('角色名称')).toHaveValue('老周')
})

/** 造一集：标题 + 若干「cue + 台词」，用于剧集筛选用例。 */
function seedEpisodeWithCues(
  runtime: ReturnType<typeof createTestRuntime>,
  title: string,
  cues: string[],
) {
  const episodeId = createEpisode(runtime.session, { title })
  const heading = runtime.session
    .getEpisodeBlocks(episodeId)
    .find((block) => block.type === 'sceneHeading')
  if (heading?.type !== 'sceneHeading') throw new Error('episode has no scene')
  const result = appendBlocks(runtime.session, runtime.entityStore, {
    sceneId: heading.sceneId,
    blocks: cues.flatMap((character) => [
      { type: 'characterCue' as const, character },
      { type: 'dialogue' as const, text: '台词' },
    ]),
  })
  expect(result.ok).toBe(true)
  return episodeId
}

test('按剧集筛选出场角色，统计徽章保持全剧口径', async () => {
  const runtime = createTestRuntime()
  // 第二集：林萧 + 老周都出场；第一集只有林萧。
  seedEpisodeWithCues(runtime, '第二集', ['林萧', '老周'])
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CharactersView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('林萧')
  expect(screen.getByTestId('entity-card-character_001')).toBeInTheDocument()
  expect(screen.getByTestId('entity-card-character_002')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: '按剧集筛选' })).toHaveTextContent('全部剧集')

  // 筛第一集：老周没有出场，被隐藏。
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const episode1 = await screen.findByRole('option', { name: '暗河' })
  fireEvent.mouseMove(episode1)
  fireEvent.click(episode1)
  await waitFor(() =>
    expect(screen.queryByTestId('entity-card-character_002')).not.toBeInTheDocument(),
  )
  expect(screen.getByTestId('entity-card-character_001')).toBeInTheDocument()

  // 筛第二集：两人都在；林萧徽章仍是全剧 3 场 3 句，而不是当集 1 场 1 句。
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const episode2 = await screen.findByRole('option', { name: '第二集' })
  fireEvent.mouseMove(episode2)
  fireEvent.click(episode2)
  await screen.findByTestId('entity-card-character_002')
  const linxiaoCard = screen.getByTestId('entity-card-character_001')
  expect(within(linxiaoCard).getAllByText('3')).toHaveLength(2)
})

test('筛选到没有出场角色的剧集时显示空状态', async () => {
  const runtime = createTestRuntime()
  createEpisode(runtime.session, { title: '空集' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CharactersView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('林萧')
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const empty = await screen.findByRole('option', { name: '空集' })
  fireEvent.mouseMove(empty)
  fireEvent.click(empty)

  expect(await screen.findByText('《空集》暂无出场角色')).toBeInTheDocument()
  expect(screen.queryByTestId('entity-card-character_001')).not.toBeInTheDocument()
})
