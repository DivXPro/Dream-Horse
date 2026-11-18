import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createEpisode, type LocationId } from '@dreamloom/script-core'
import { LocationsView } from '../src/views/LocationsView.js'
import { Toaster } from '../src/components/ui/sonner.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

function renderLocationsWithImageGen(fetchFn: typeof fetch) {
  const runtime = {
    ...createTestRuntime(),
    imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
  }
  return {
    runtime,
    ...render(
      <AppRuntimeContext.Provider value={runtime}>
        <LocationsView />
      </AppRuntimeContext.Provider>,
    ),
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeImageGenFetch(
  posted: Record<string, unknown>[],
  initialJobs: Record<string, unknown>[] = [],
  result: { status?: 'running' | 'succeeded' | 'failed'; error?: string } = {},
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/image-gen/providers')) {
      return jsonResponse({ providers: [], defaultProvider: null })
    }
    if (url.includes('/image-gen/agent-jobs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(body)
      const status = result.status ?? 'running'
      return jsonResponse({
        job: {
          id: `job_${posted.length}`,
          dramaId: 'dreamloom',
          provider: 'mock',
          model: null,
          status,
          request: body,
          assetIds: status === 'succeeded' ? [`asset_generated_${posted.length}`] : null,
          error: status === 'failed' ? { code: 'GENERATION_FAILED', message: result.error ?? '生成失败' } : null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      })
    }
    if (url.includes('/image-gen/jobs')) return jsonResponse({ jobs: initialJobs })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
}

test('首次生成多视角时自动生成俯视图，成功后再以主图和俯视图继续', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch(posted, [], { status: 'succeeded' }))
  const card = await screen.findByTestId('entity-card-location_001')
  expect(within(card).queryByRole('button', { name: '生成多视角' })).toBeNull()

  fireEvent.change(screen.getByTestId('avatar-input-location_001'), {
    target: { files: [new File(['x'], 'dock.png', { type: 'image/png' })] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getLocation('location_001')?.imageAssetId).toBe('asset_test')
  })
  fireEvent.click(await within(card).findByRole('button', { name: '生成多视角' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(2))
  expect(posted[0]).toMatchObject({
    mode: 'image_to_image',
    targetAssetType: 'location_image',
    refId: 'location_001',
    referenceAssetIds: ['asset_test'],
    size: { width: 1024, height: 1024 },
    binding: { entity: 'location', entityId: 'location_001', field: 'topViewAssetId' },
  })
  expect(String(posted[0]?.prompt)).toContain('俯视布局图')
  expect(posted[1]).toMatchObject({
    mode: 'image_to_image',
    targetAssetType: 'location_image',
    refId: 'location_001',
    referenceAssetIds: ['asset_test', 'asset_generated_1'],
    size: { width: 1024, height: 1024 },
    binding: { entity: 'location', entityId: 'location_001', field: 'multiViewAssetId' },
    brief: {
      references: ['场地「旧货码头」堪景图', '场地「旧货码头」俯视布局图'],
    },
  })
  expect(String(posted[1]?.prompt)).toContain('全景、正面、侧面、俯视')
})

test('多视角任务提交失败时显示服务端错误并恢复生成入口', async () => {
  const baseFetch = makeImageGenFetch([])
  const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/image-gen/agent-jobs') && init?.method === 'POST') {
      return Promise.resolve(
        jsonResponse({ error: { code: 'INVALID_BODY', message: '参考图不可用' } }, 400),
      )
    }
    return baseFetch(input, init)
  }) as unknown as typeof fetch
  const runtime = {
    ...createTestRuntime(),
    imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
  }
  const location = runtime.entityStore.getLocation('location_001')!
  runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <LocationsView />
      <Toaster />
    </AppRuntimeContext.Provider>,
  )
  const card = await screen.findByTestId('entity-card-location_001')

  fireEvent.click(await within(card).findByRole('button', { name: '生成多视角' }))

  expect(await screen.findByText('多视角生成任务提交失败')).toBeVisible()
  expect(await screen.findByText('参考图不可用')).toBeVisible()
  expect(await within(card).findByRole('button', { name: '生成多视角' })).toBeEnabled()
  expect(within(card).getByTestId('media-busy')).toHaveAttribute('data-busy', 'false')
})

test('自动俯视图生成失败时停止接力，不提交多视角任务', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderLocationsWithImageGen(
    makeImageGenFetch(posted, [], { status: 'failed', error: '俯视布局失败' }),
  )
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-location_001')

  fireEvent.click(await within(card).findByRole('button', { name: '生成多视角' }))

  const errorDialog = await screen.findByRole('alertdialog')
  expect(errorDialog).toHaveTextContent('俯视布局失败')
  expect(posted).toHaveLength(1)
  expect(posted[0]).toMatchObject({ binding: { field: 'topViewAssetId' } })
  fireEvent.click(within(errorDialog).getByRole('button', { name: '关闭' }))
  expect(await within(card).findByRole('button', { name: '生成多视角' })).toBeEnabled()
})

test('场地默认展示多视角并可切换堪景图、俯视图与多视角', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  expect(await within(card).findByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
  fireEvent.click(within(card).getByTestId('multi-view-main-location_001'))
  expect(within(card).getByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
  fireEvent.click(within(card).getByTestId('top-view-derived-location_001'))
  expect(within(card).getByRole('img', { name: '旧货码头俯视图' })).toHaveAttribute(
    'src',
    '/api/assets/asset_top',
  )
  fireEvent.click(within(card).getByTestId('multi-view-derived-location_001'))
  expect(within(card).getByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
})

test('挂载时只有主图，派生图出现后自动切到多视角', async () => {
  const fetchFn = makeImageGenFetch([])
  const runtime = {
    ...createTestRuntime(),
    imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
  }
  const location = runtime.entityStore.getLocation('location_001')!
  runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <LocationsView />
    </AppRuntimeContext.Provider>,
  )
  const card = await screen.findByTestId('entity-card-location_001')
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )

  act(() => {
    const current = runtime.entityStore.getLocation('location_001')!
    runtime.entityStore.upsertLocation({ ...current, multiViewAssetId: 'asset_multi' })
  })
  expect(await within(card).findByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
})

test('切换到尚未生成的派生视图时显示该视图的空占位，而不是复用主图', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-location_001')
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )

  const tablist = within(card).getByRole('tablist', { name: '旧货码头堪景图视图' })
  expect(tablist).toHaveClass('group-data-horizontal/tabs:h-6')

  fireEvent.click(within(card).getByTestId('top-view-derived-location_001'))
  expect(within(card).queryByRole('img')).toBeNull()
  expect(within(card).getByText('俯视图尚未生成')).toBeInTheDocument()

  fireEvent.click(within(card).getByTestId('multi-view-derived-location_001'))
  expect(within(card).queryByRole('img')).toBeNull()
  expect(within(card).getByText('多视角尚未生成')).toBeInTheDocument()

  fireEvent.click(within(card).getByTestId('multi-view-main-location_001'))
  expect(within(card).getByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
})

test('资源卡片图标按钮悬停时显示功能名称 tooltip', async () => {
  const user = userEvent.setup()
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-location_001')
  const generate = await within(card).findByRole('button', { name: '生成多视角' })

  await user.hover(generate)

  expect(await screen.findByRole('tooltip')).toHaveTextContent('生成多视角')
})

test('多视角任务失败后重试直接重发派生链，不打开主图弹窗或改写主图', async () => {
  const posted: Record<string, unknown>[] = []
  const failedJob = {
    id: 'job_failed_multi',
    dramaId: 'dreamloom',
    provider: 'mock',
    model: null,
    status: 'failed',
    request: {
      prompt: '旧货码头场景多视角堪景图',
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: 'location_001',
      referenceAssetIds: ['asset_main'],
      size: { width: 1024, height: 1024 },
      n: 1,
      options: {},
      binding: { entity: 'location', entityId: 'location_001', field: 'multiViewAssetId' },
    },
    assetIds: null,
    error: { code: 'GENERATION_FAILED', message: '多视角生成失败' },
    createdAt: 1,
    updatedAt: 1,
  }
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch(posted, [failedJob]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  expect(within(card).queryByRole('alert')).toBeNull()
  const errorDialog = await screen.findByRole('alertdialog')
  expect(errorDialog).toHaveTextContent('生图失败')
  expect(errorDialog).toHaveTextContent('多视角生成失败')
  fireEvent.click(within(errorDialog).getByRole('button', { name: '重试' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({
    referenceAssetIds: ['asset_main', 'asset_top'],
    binding: { entity: 'location', entityId: 'location_001', field: 'multiViewAssetId' },
  })
  expect(runtime.entityStore.getLocation('location_001')?.imageAssetId).toBe('asset_main')
  expect(posted).toHaveLength(1)
})

test('重抽多视角需确认，取消不发请求，确认后以主图重生成派生字段', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(await within(card).findByRole('button', { name: '重抽多视角' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(posted).toHaveLength(0)

  fireEvent.click(within(card).getByRole('button', { name: '重抽多视角' }))
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: '确认重抽' }),
  )
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({
    mode: 'image_to_image',
    targetAssetType: 'location_image',
    refId: 'location_001',
    referenceAssetIds: ['asset_main', 'asset_top'],
    binding: { entity: 'location', entityId: 'location_001', field: 'multiViewAssetId' },
  })
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(posted).toHaveLength(1)
})

test('删除多视角保留主图并退回主图视图', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(await within(card).findByRole('button', { name: '删除多视角' }))
  await waitFor(() => {
    const next = runtime.entityStore.getLocation('location_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.multiViewAssetId).toBeUndefined()
  })
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
})

test('场地全屏预览从当前显示的多视角开始', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  await within(card).findByRole('img', { name: '旧货码头多视角' })
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  const preview = await screen.findByTestId('image-preview-overlay')
  expect(within(preview).getByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
  expect(within(preview).getByRole('button', { name: '下一张图片' })).toBeDisabled()
  fireEvent.click(within(preview).getByRole('button', { name: '上一张图片' }))
  expect(within(preview).getByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
})

test('场地主图预览可点击下一张查看多视角', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(await within(card).findByTestId('multi-view-main-location_001'))
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  const preview = await screen.findByTestId('image-preview-overlay')
  expect(within(preview).getByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
  const next = within(preview).getByRole('button', { name: '下一张图片' })
  expect(next).toBeEnabled()
  fireEvent.click(next)
  expect(within(preview).getByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
  expect(next).toBeDisabled()
})

test('场地多视角可直接上传并保留主图', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  })
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'multi.png', { type: 'image/png' })
  fireEvent.change(await screen.findByTestId('multi-view-input-location_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const next = runtime.entityStore.getLocation('location_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.multiViewAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'location_image')
  expect(await screen.findByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_test',
  )
})

test('俯视图上传替换保留主图并清除旧多视角', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(await within(card).findByTestId('top-view-derived-location_001'))
  const file = new File(['png-bytes'], 'top.png', { type: 'image/png' })
  fireEvent.change(await screen.findByTestId('top-view-input-location_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const next = runtime.entityStore.getLocation('location_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.topViewAssetId).toBe('asset_test')
    expect(next?.multiViewAssetId).toBeUndefined()
  })
})

test('删除俯视图保留主图和已有多视角', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(await within(card).findByTestId('top-view-derived-location_001'))
  fireEvent.click(await within(card).findByRole('button', { name: '删除俯视图' }))
  await waitFor(() => {
    const next = runtime.entityStore.getLocation('location_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.topViewAssetId).toBeUndefined()
    expect(next?.multiViewAssetId).toBe('asset_multi')
  })
})

test('主图视图可重新生成堪景图', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(within(card).getByTestId('multi-view-main-location_001'))
  fireEvent.click(await within(card).findByRole('button', { name: '重抽堪景图' }))
  // 直出模式:不弹提示词编辑弹窗,直接提交堪景图任务。
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({
    targetAssetType: 'location_image',
    refId: 'location_001',
    binding: { entity: 'location', entityId: 'location_001', field: 'imageAssetId' },
  })
  expect(String(posted[0].prompt)).toContain('旧货码头')
})

test('删除场地主图时一并清除俯视图和多视角，避免遗留不可见的派生图', async () => {
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  fireEvent.click(within(card).getByTestId('multi-view-main-location_001'))
  fireEvent.click(await within(card).findByRole('button', { name: '删除堪景图' }))
  await waitFor(() => {
    const next = runtime.entityStore.getLocation('location_001')
    expect(next?.imageAssetId).toBeUndefined()
    expect(next?.topViewAssetId).toBeUndefined()
    expect(next?.multiViewAssetId).toBeUndefined()
  })
})

test('图片生成不可用时场地主图操作仍使用堪景图文案', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({ ...location, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-location_001')
  expect(await within(card).findByRole('button', { name: '删除堪景图' })).toBeInTheDocument()
  expect(within(card).queryByRole('button', { name: '删除形象图' })).toBeNull()
})

test('场地生成任务运行中隐藏多视角生成重抽和删除并保留 busy 遮罩', async () => {
  const runningJob = {
    id: 'job_running',
    dramaId: 'dreamloom',
    provider: 'mock',
    model: null,
    status: 'running',
    request: {
      prompt: '旧货码头场景多视角堪景图',
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: 'location_001',
      referenceAssetIds: ['asset_main'],
      size: { width: 1024, height: 1024 },
    },
    assetIds: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
  }
  const { runtime } = renderLocationsWithImageGen(makeImageGenFetch([], [runningJob]))
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-location_001')
  await waitFor(() => expect(within(card).getByTestId('media-busy')).toHaveAttribute('data-busy', 'true'))
  expect(within(card).queryByRole('button', { name: '生成多视角' })).toBeNull()
  expect(within(card).queryByRole('button', { name: '重抽多视角' })).toBeNull()
  expect(within(card).queryByRole('button', { name: '删除多视角' })).toBeNull()
})

test('总览展示场地卡片与统计徽章，新建场地保存后才出现在列表', async () => {
  const { runtime, container } = renderWithRuntime(<LocationsView />)
  expect(await screen.findByText('旧货码头')).toBeInTheDocument()
  expect(screen.getByText('茶馆后门')).toBeInTheDocument()
  // 统计徽章(纯数字,单位由图标表达):旧货码头 2 场 1 人;茶馆后门 1 场 0 人。
  const dockCard = screen.getByTestId('entity-card-location_001')
  expect(within(dockCard).getAllByText('2')).toHaveLength(1)
  expect(within(dockCard).getAllByText('1')).toHaveLength(1)
  const teaCard = screen.getByTestId('entity-card-location_002')
  expect(within(teaCard).getAllByText('1')).toHaveLength(1)
  expect(within(teaCard).getAllByText('0')).toHaveLength(1)
  // 描述兜底文案
  expect(screen.getAllByText('暂无场地描述…').length).toBeGreaterThan(0)
  // 场地无颜色：占位区用虚线边框而非渐变。
  const card = screen.getByTestId('entity-card-location_001')
  expect(card.querySelector('[data-placeholder-variant="dashed"]')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '新建场地' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(runtime.entityStore.getLocations()).toHaveLength(2)
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(2)
  expect(within(drawer).queryByLabelText('场地分组')).not.toBeInTheDocument()
  fireEvent.change(within(drawer).getByLabelText('场地名称'), { target: { value: '雨夜码头' } })
  fireEvent.change(within(drawer).getByLabelText('场地描述'), { target: { value: '靠海的旧码头' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))

  expect(await screen.findByText('雨夜码头')).toBeInTheDocument()
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(3)
  const locations = runtime.entityStore.getLocations()
  expect(locations).toHaveLength(3)
  expect(locations[2]).toMatchObject({ name: '雨夜码头', description: '靠海的旧码头' })
})

test('取消新建场地不会创建空白卡片', async () => {
  const { runtime, container } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  fireEvent.click(screen.getByRole('button', { name: '新建场地' }))
  await screen.findByTestId('entity-edit-drawer')
  fireEvent.click(document.querySelector('[data-slot="sheet-overlay"]')!)

  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  expect(runtime.entityStore.getLocations()).toHaveLength(2)
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(2)
})

test('无图场地显示默认 SVG 场景插画，上传主图后自动替换', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  const card = screen.getByTestId('entity-card-location_001')
  const placeholder = within(card).getByRole('img', { name: '默认场地场景插画' })
  expect(placeholder.tagName.toLowerCase()).toBe('svg')
  expect(placeholder.querySelector('path[d^="M160 116"]')).toBeNull()
  expect(placeholder.querySelector('circle[cx="160"][cy="148"]')).toBeNull()
  expect(within(card).getByText('上传堪景图')).toBeInTheDocument()

  fireEvent.change(screen.getByTestId('avatar-input-location_001'), {
    target: { files: [new File(['x'], 'dock.png', { type: 'image/png' })] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getLocation('location_001')?.imageAssetId).toBe('asset_test')
  })
  expect(within(card).queryByRole('img', { name: '默认场地场景插画' })).toBeNull()
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_test',
  )
})

test('上传替换场地主图时清除旧俯视图与多视角', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  const location = runtime.entityStore.getLocation('location_001')!
  act(() => {
    runtime.entityStore.upsertLocation({
      ...location,
      imageAssetId: 'asset_old_main',
      topViewAssetId: 'asset_old_top',
      multiViewAssetId: 'asset_old_multi',
    })
  })
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'matou.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-location_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const matou = runtime.entityStore.getLocations().find((l) => l.id === 'location_001')
    expect(matou?.imageAssetId).toBe('asset_test')
    expect(matou?.topViewAssetId).toBeUndefined()
    expect(matou?.multiViewAssetId).toBeUndefined()
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'location_image')
  const image = await screen.findByRole('img', { name: '旧货码头' })
  expect(image).toHaveAttribute('src', '/api/assets/asset_test')
  // 未上传的茶馆后门仍是虚线占位与默认 SVG，没有实际场地图。
  const chaguanCard = screen.getByTestId('entity-card-location_002')
  expect(within(chaguanCard).queryByRole('img', { name: '茶馆后门' })).not.toBeInTheDocument()
  expect(within(chaguanCard).getByRole('img', { name: '默认场地场景插画' })).toBeInTheDocument()
})

test('编辑按钮打开场地抽屉，分组字段可编辑并保存', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  const card = await screen.findByTestId('entity-card-location_001')
  expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('场地名称')).toHaveValue('旧货码头')
  expect(within(drawer).queryByText('关系')).not.toBeInTheDocument()
  expect(within(drawer).queryByRole('combobox', { name: '对方场地' })).not.toBeInTheDocument()

  const groupInput = within(drawer).getByLabelText('场地分组')
  fireEvent.change(groupInput, { target: { value: '城外' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))
  await waitFor(() => {
    const matou = runtime.entityStore.getLocations().find((l) => l.id === 'location_001')
    expect(matou?.groupName).toBe('城外')
  })
})

test('场地清单 tab 渲染语义表格，编辑动作打开场地抽屉', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  // 场地页的关系图谱已被清单取代（关系图谱仍保留在人物页）。
  expect(screen.queryByRole('tab', { name: '关系图谱' })).toBeNull()

  // 给茶馆后门补一条真实描述，清单应展示它而不是兜底文案。
  act(() => {
    const teaHouse = runtime.entityStore.getLocation('location_002')!
    runtime.entityStore.upsertLocation({ ...teaHouse, description: '霓虹灯下的窄巷' })
  })

  fireEvent.click(screen.getByRole('tab', { name: '场地清单' }))
  const table = screen.getByRole('table')
  expect(within(table).getByText('旧货码头')).toBeInTheDocument()
  expect(within(table).getByText('茶馆后门')).toBeInTheDocument()
  expect(within(table).getByText('霓虹灯下的窄巷')).toBeInTheDocument()
  // 两颗种子场地都无分组 → 未分组兜底；旧货码头无描述 → 描述兜底。
  expect(within(table).getAllByText('未分组')).toHaveLength(2)
  expect(within(table).getByText('暂无场地描述…')).toBeInTheDocument()
  // 分类列头用地道措辞「分组」。
  expect(screen.getByRole('columnheader', { name: '分组' })).toBeInTheDocument()

  fireEvent.click(within(table).getByRole('button', { name: '编辑茶馆后门' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('场地名称')).toHaveValue('茶馆后门')
})

/** 造一集：只含一个场景，并把场景挂到指定场地。 */
function seedEpisodeAtLocation(
  runtime: ReturnType<typeof createTestRuntime>,
  title: string,
  locationId: LocationId,
) {
  const episodeId = createEpisode(runtime.session, { title })
  const heading = runtime.session
    .getEpisodeBlocks(episodeId)
    .find((block) => block.type === 'sceneHeading')
  if (heading?.type !== 'sceneHeading') throw new Error('episode has no scene')
  runtime.session.setSceneLocationRef(heading.sceneId, locationId)
  return episodeId
}

test('按剧集筛选场地总览，并与场地清单共享筛选', async () => {
  const runtime = createTestRuntime()
  seedEpisodeAtLocation(runtime, '第二集', 'location_002' as LocationId)
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <LocationsView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('旧货码头')
  expect(screen.getByTestId('entity-card-location_001')).toBeInTheDocument()
  expect(screen.getByTestId('entity-card-location_002')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const option = await screen.findByRole('option', { name: '第二集' })
  fireEvent.mouseMove(option)
  fireEvent.click(option)

  await waitFor(() =>
    expect(screen.queryByTestId('entity-card-location_001')).not.toBeInTheDocument(),
  )
  expect(screen.getByTestId('entity-card-location_002')).toBeInTheDocument()

  // 切到清单，筛选状态保持。
  fireEvent.click(screen.getByRole('tab', { name: '场地清单' }))
  const table = screen.getByRole('table')
  expect(within(table).getByText('茶馆后门')).toBeInTheDocument()
  expect(within(table).queryByText('旧货码头')).not.toBeInTheDocument()
})

test('筛选到没有场地的剧集时总览与清单都显示空状态', async () => {
  const runtime = createTestRuntime()
  createEpisode(runtime.session, { title: '空集' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <LocationsView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('旧货码头')
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const empty = await screen.findByRole('option', { name: '空集' })
  fireEvent.mouseMove(empty)
  fireEvent.click(empty)

  expect(await screen.findByText('《空集》暂无场地')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '场地清单' }))
  expect(await screen.findByText('《空集》暂无场地')).toBeInTheDocument()
})
