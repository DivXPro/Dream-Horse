import '@testing-library/jest-dom/vitest'
import { afterEach, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createEpisode, type SetId } from '@dreamloom/script-core'
import { SetsView } from '../src/views/SetsView.js'
import { EntityCardById } from '../src/components/EntityMentionCard.js'
import { Toaster } from '../src/components/ui/sonner.js'
import { GenerationQueue } from '../src/components/GenerationQueue.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'
import { mockWorkspaceEvents } from './mockWorkspaceEvents.js'
import { WorkspaceRealtime } from '../src/realtime/WorkspaceRealtime.js'
import type { ImageGenJobDto } from '../src/imagegen/api.js'

afterEach(() => vi.unstubAllGlobals())

function renderSetsWithImageGen(fetchFn: typeof fetch, realtime = false) {
  const runtime = {
    ...createTestRuntime(),
    imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
  }
  return {
    runtime,
    ...render(
      <AppRuntimeContext.Provider value={runtime}>
        {realtime ? (
          <WorkspaceRealtime eventsUrl="/events">
            <SetsView />
            <GenerationQueue chatOpen={false} />
          </WorkspaceRealtime>
        ) : <SetsView />}
      </AppRuntimeContext.Provider>,
    ),
  }
}

async function openImageActions(card: HTMLElement) {
  await userEvent.click(within(card).getByRole('button', { name: '操作' }))
  return within(await screen.findByRole('menu'))
}

async function requestImageDeletion(card: HTMLElement, name: string) {
  const menu = await openImageActions(card)
  await userEvent.click(menu.getByRole('menuitem', { name }))
  return within(await screen.findByRole('alertdialog'))
}

test('Agent 生图让已打开的卡片显示目标槽位，完成后刷新图片并保留用户选中的主图', async () => {
  const events = mockWorkspaceEvents()
  const jobs: ImageGenJobDto[] = []
  const submitted: Record<string, unknown>[] = []
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch(submitted, jobs), true)
  const set = runtime.entityStore.getSet('set_001')!
  act(() => runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' }))
  const refresh = vi.spyOn(runtime.entityStore, 'refresh').mockImplementation(async () => {
    if (jobs.some((job) => job.status === 'succeeded')) {
      runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main', topViewAssetId: 'asset_agent_top' })
    }
  })
  const card = await screen.findByTestId('entity-card-set_001')
  const mainTab = within(card).getByTestId('multi-view-main-set_001')
  fireEvent.click(mainTab)
  act(() => events.open())

  const queued: ImageGenJobDto = {
    id: 'agent_top_view', dramaId: 'dreamloom', provider: 'fake', model: null, status: 'queued',
    request: {
      prompt: '俯视布局图', mode: 'image_to_image', size: { width: 1024, height: 1024 },
      targetAssetType: 'set_image', referenceAssetIds: ['asset_main'], n: 1, options: {}, refId: set.id,
      binding: { entity: 'set', entityId: set.id, field: 'topViewAssetId' },
    },
    assetIds: null, error: null, createdAt: 5, updatedAt: 5,
  }
  jobs.push(queued)
  act(() => events.emit('imageJobs'))
  await waitFor(() => expect(within(card).getByTestId('media-job-status')).toHaveTextContent(/俯视.*排队中/))
  expect(screen.getByRole('button', { name: /生成任务队列.*1/ })).toBeInTheDocument()
  jobs[0] = { ...queued, status: 'running', updatedAt: 6 }
  act(() => events.emit('imageJobs'))
  await waitFor(() => expect(within(card).getByTestId('media-job-status')).toHaveTextContent(/俯视.*生成中/))
  jobs[0] = { ...queued, status: 'succeeded', updatedAt: 7, assetIds: ['asset_agent_top'] }
  act(() => events.emit('imageJobs'))
  await waitFor(() => expect(within(card).getByTestId('media-job-status')).toHaveTextContent(/俯视.*已更新/))
  expect(refresh).toHaveBeenCalledWith(expect.arrayContaining(['sets']))
  expect(screen.queryByRole('button', { name: /生成任务队列/ })).toBeNull()
  expect(mainTab).toHaveAttribute('aria-selected', 'true')
  fireEvent.click(within(card).getByTestId('top-view-derived-set_001'))
  expect(await within(card).findByRole('img', { name: '旧货码头俯视图' })).toHaveAttribute('src', '/api/assets/asset_agent_top')
  expect(submitted).toHaveLength(0)
  expect(events.connections).toHaveLength(1)

  act(() => events.disconnect())
  jobs.push({
    ...queued, id: 'agent_multi_failed', status: 'failed', createdAt: 8, updatedAt: 9,
    request: { ...queued.request, binding: { entity: 'set', entityId: set.id, field: 'multiViewAssetId' } },
    error: { code: 'PROVIDER_ERROR', message: '多视角生成失败' },
  })
  expect(await within(card).findByText(/多视角.*生成失败/, {}, { timeout: 3000 })).toBeVisible()
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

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
    if (url.includes('/image-gen/entity-image-jobs') && init?.method === 'POST') {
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
          request: {
            refId: body.entityId,
            targetAssetType: 'set_image',
            binding: {
              entity: 'set',
              entityId: body.entityId,
              field: body.kind === 'scout' ? 'imageAssetId'
                : body.kind === 'top_view' ? 'topViewAssetId' : 'multiViewAssetId',
            },
          },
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
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch(posted, [], { status: 'succeeded' }))
  const card = await screen.findByTestId('entity-card-set_001')
  expect(within(card).queryByRole('button', { name: '生成多视角' })).toBeNull()

  fireEvent.change(screen.getByTestId('avatar-input-set_001'), {
    target: { files: [new File(['x'], 'dock.png', { type: 'image/png' })] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getSet('set_001')?.imageAssetId).toBe('asset_test')
  })
  fireEvent.click(await within(card).findByRole('tab', { name: '多视角' }))
  fireEvent.click(within(card).getByRole('button', { name: '生成多视角' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(2))
  expect(posted[0]).toEqual({ entityId: 'set_001', kind: 'top_view' })
  expect(posted[1]).toEqual({ entityId: 'set_001', kind: 'multi_view', topViewJobId: 'job_1' })
})

test('多视角任务提交失败时显示服务端错误并恢复生成入口', async () => {
  const baseFetch = makeImageGenFetch([])
  const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/image-gen/entity-image-jobs') && init?.method === 'POST') {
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
  const set = runtime.entityStore.getSet('set_001')!
  runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <SetsView />
      <Toaster />
    </AppRuntimeContext.Provider>,
  )
  const card = await screen.findByTestId('entity-card-set_001')

  fireEvent.click(await within(card).findByRole('tab', { name: '多视角' }))
  fireEvent.click(within(card).getByRole('button', { name: '生成多视角' }))

  expect(await screen.findByText('多视角生成任务提交失败')).toBeVisible()
  expect(await screen.findByText('参考图不可用')).toBeVisible()
  expect(await within(card).findByRole('button', { name: '生成多视角' })).toBeEnabled()
  expect(within(card).getByTestId('media-busy')).toHaveAttribute('data-busy', 'false')
})

test('自动俯视图生成失败时停止接力，不提交多视角任务', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderSetsWithImageGen(
    makeImageGenFetch(posted, [], { status: 'failed', error: '俯视布局失败' }),
  )
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-set_001')

  fireEvent.click(await within(card).findByRole('tab', { name: '多视角' }))
  fireEvent.click(within(card).getByRole('button', { name: '生成多视角' }))

  const errorDialog = await screen.findByRole('alertdialog')
  expect(errorDialog).toHaveTextContent('俯视布局失败')
  expect(posted).toHaveLength(1)
  expect(posted[0]).toEqual({ entityId: 'set_001', kind: 'top_view' })
  fireEvent.click(within(errorDialog).getByRole('button', { name: '关闭' }))
  expect(await within(card).findByRole('button', { name: '生成多视角' })).toBeEnabled()
})

test('布景默认展示多视角并可切换堪景图、俯视图与多视角', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  expect(await within(card).findByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
  fireEvent.click(within(card).getByTestId('multi-view-main-set_001'))
  expect(within(card).getByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
  fireEvent.click(within(card).getByTestId('top-view-derived-set_001'))
  expect(within(card).getByRole('img', { name: '旧货码头俯视图' })).toHaveAttribute(
    'src',
    '/api/assets/asset_top',
  )
  fireEvent.click(within(card).getByTestId('multi-view-derived-set_001'))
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
  const set = runtime.entityStore.getSet('set_001')!
  runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <SetsView />
    </AppRuntimeContext.Provider>,
  )
  const card = await screen.findByTestId('entity-card-set_001')
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )

  act(() => {
    const current = runtime.entityStore.getSet('set_001')!
    runtime.entityStore.upsertSet({ ...current, multiViewAssetId: 'asset_multi' })
  })
  expect(await within(card).findByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_multi',
  )
})

test('切换到尚未生成的派生视图时显示该视图的空占位，而不是复用主图', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-set_001')
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )

  fireEvent.click(within(card).getByTestId('top-view-derived-set_001'))
  expect(within(card).queryByRole('img')).toBeNull()
  expect(within(card).getByText('俯视图尚未生成')).toBeInTheDocument()

  fireEvent.click(within(card).getByTestId('multi-view-derived-set_001'))
  expect(within(card).queryByRole('img')).toBeNull()
  expect(within(card).getByText('多视角尚未生成')).toBeInTheDocument()

  fireEvent.click(within(card).getByTestId('multi-view-main-set_001'))
  expect(within(card).getByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
})

test('布景卡片可用键盘打开操作菜单，并从当前视图进入高级生成', async () => {
  const user = userEvent.setup()
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-set_001')
  await user.click(within(card).getByRole('tab', { name: '俯视图' }))
  expect(within(card).getByRole('button', { name: '生成俯视图' })).toBeEnabled()
  expect(within(card).queryByRole('button', { name: '上传俯视图' })).toBeNull()
  const actions = within(card).getByRole('button', { name: '操作' })
  actions.focus()
  await user.keyboard('{Enter}')
  const menu = within(await screen.findByRole('menu'))
  expect(menu.getByRole('menuitem', { name: '上传俯视图' })).toBeEnabled()
  expect(menu.queryByRole('menuitem', { name: '上传堪景图' })).toBeNull()
  await user.click(menu.getByRole('menuitem', { name: '高级生成' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByRole('combobox', { name: '目标图位' })).toHaveTextContent('俯视图')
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
      targetAssetType: 'set_image',
      refId: 'set_001',
      referenceAssetIds: ['asset_main'],
      size: { width: 1024, height: 1024 },
      n: 1,
      options: {},
      binding: { entity: 'set', entityId: 'set_001', field: 'multiViewAssetId' },
    },
    assetIds: null,
    error: { code: 'GENERATION_FAILED', message: '多视角生成失败' },
    createdAt: 1,
    updatedAt: 1,
  }
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch(posted, [failedJob]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  expect(within(card).queryByRole('alert')).toBeNull()
  const errorDialog = await screen.findByRole('alertdialog')
  expect(errorDialog).toHaveTextContent('生图失败')
  expect(errorDialog).toHaveTextContent('多视角生成失败')
  fireEvent.click(within(errorDialog).getByRole('button', { name: '重试' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ entityId: 'set_001', kind: 'multi_view' })
  expect(runtime.entityStore.getSet('set_001')?.imageAssetId).toBe('asset_main')
  expect(posted).toHaveLength(1)
})

test.each([
  ['俯视图', '重抽俯视图', 'top_view'],
  ['多视角', '重抽多视角', 'multi_view'],
])('%s重抽直接生成，不再二次确认', async (view, action, kind) => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  fireEvent.click(within(card).getByRole('tab', { name: view }))
  fireEvent.click(await within(card).findByRole('button', { name: action }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted).toEqual([{ entityId: 'set_001', kind }])
})

test('删除多视角保留主图并退回主图视图', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  const firstDialog = await requestImageDeletion(card, '删除多视角')
  await userEvent.click(firstDialog.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(runtime.entityStore.getSet('set_001')?.multiViewAssetId).toBe('asset_multi')
  const dialog = await requestImageDeletion(card, '删除多视角')
  await userEvent.click(dialog.getByRole('button', { name: '删除' }))
  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.multiViewAssetId).toBeUndefined()
  })
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_main',
  )
})

test('布景全屏预览从当前显示的多视角开始', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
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

test('布景主图预览可点击下一张查看多视角', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  fireEvent.click(await within(card).findByTestId('multi-view-main-set_001'))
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

test('布景多视角可直接上传并保留主图', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  })
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'multi.png', { type: 'image/png' })
  const card = screen.getByTestId('entity-card-set_001')
  await userEvent.click(within(card).getByRole('tab', { name: '多视角' }))
  const input = within(card).getByTestId('multi-view-input-set_001')
  const openFilePicker = vi.spyOn(input, 'click')
  const menu = await openImageActions(card)
  await userEvent.click(menu.getByRole('menuitem', { name: '上传多视角' }))
  expect(openFilePicker).toHaveBeenCalledOnce()
  fireEvent.change(input, {
    target: { files: [file] },
  })
  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.multiViewAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'set_image')
  expect(await screen.findByRole('img', { name: '旧货码头多视角' })).toHaveAttribute(
    'src',
    '/api/assets/asset_test',
  )
})

test('俯视图上传替换保留主图并清除旧多视角', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  fireEvent.click(await within(card).findByTestId('top-view-derived-set_001'))
  const file = new File(['png-bytes'], 'top.png', { type: 'image/png' })
  fireEvent.change(await screen.findByTestId('top-view-input-set_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.topViewAssetId).toBe('asset_test')
    expect(next?.multiViewAssetId).toBeUndefined()
  })
})

test.each([
  ['布景总览', <SetsView />],
  ['布景卡片', <EntityCardById kind="set" setId={'set_001' as SetId} />],
] as const)('%s 首次上传或重复选择同一俯视图保留多视角，更换俯视图后清除多视角', async (_label, view) => {
  const { runtime } = renderWithRuntime(view)
  const set = runtime.entityStore.getSet('set_001')!
  act(() => runtime.entityStore.upsertSet({ ...set, imageAssetId: 'scout', multiViewAssetId: 'multi' }))
  const input = await screen.findByTestId('top-view-input-set_001')
  const upload = vi.spyOn(runtime.assetStore, 'upload')
  for (const [assetId, expectedMulti] of [['top', 'multi'], ['top', 'multi'], ['another-top', undefined]] as const) {
    upload.mockResolvedValueOnce({ assetId })
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['png'], 'top.png', { type: 'image/png' })] } })
    })
    const current = runtime.entityStore.getSet(set.id)!
    expect(current.topViewAssetId).toBe(assetId)
    expect(current.multiViewAssetId).toBe(expectedMulti)
    expect(current.imageAssetId).toBe('scout')
  }
})

test('删除俯视图保留主图和已有多视角', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  fireEvent.click(await within(card).findByTestId('top-view-derived-set_001'))
  const dialog = await requestImageDeletion(card, '删除俯视图')
  await userEvent.click(dialog.getByRole('button', { name: '删除' }))
  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001')
    expect(next?.imageAssetId).toBe('asset_main')
    expect(next?.topViewAssetId).toBeUndefined()
    expect(next?.multiViewAssetId).toBe('asset_multi')
  })
})

test('主图视图可重新生成堪景图', async () => {
  const posted: Record<string, unknown>[] = []
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch(posted))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  fireEvent.click(within(card).getByTestId('multi-view-main-set_001'))
  fireEvent.click(await within(card).findByRole('button', { name: '重抽堪景图' }))
  // 直出模式:不弹提示词编辑弹窗,直接提交堪景图任务。
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ entityId: 'set_001', kind: 'scout' })
})

test('删除布景主图时一并清除俯视图和多视角，避免遗留不可见的派生图', async () => {
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch([]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  fireEvent.click(within(card).getByTestId('multi-view-main-set_001'))
  const dialog = await requestImageDeletion(card, '删除堪景图')
  expect(dialog.getByText('删除堪景图也会移除这张卡片的俯视图和多视角。')).toBeVisible()
  expect(runtime.entityStore.getSet('set_001')?.imageAssetId).toBe('asset_main')
  await userEvent.click(dialog.getByRole('button', { name: '删除' }))
  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001')
    expect(next?.imageAssetId).toBeUndefined()
    expect(next?.topViewAssetId).toBeUndefined()
    expect(next?.multiViewAssetId).toBeUndefined()
  })
})

test('图片生成不可用时布景主图操作仍使用堪景图文案', async () => {
  const { runtime } = renderWithRuntime(<SetsView />)
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({ ...set, imageAssetId: 'asset_main' })
  })
  const card = screen.getByTestId('entity-card-set_001')
  expect(within(card).getByRole('button', { name: '重抽堪景图' })).toBeDisabled()
  const menu = await openImageActions(card)
  expect(menu.getByRole('menuitem', { name: '删除堪景图' })).toBeEnabled()
  expect(menu.queryByRole('menuitem', { name: '删除形象图' })).toBeNull()
})

test('布景生成时仍可切换视图，生成按钮与菜单中的图像操作均禁用', async () => {
  const runningJob = {
    id: 'job_running',
    dramaId: 'dreamloom',
    provider: 'mock',
    model: null,
    status: 'running',
    request: {
      prompt: '旧货码头场景多视角堪景图',
      mode: 'image_to_image',
      targetAssetType: 'set_image',
      refId: 'set_001',
      referenceAssetIds: ['asset_main'],
      size: { width: 1024, height: 1024 },
    },
    assetIds: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
  }
  const posted: unknown[] = []
  const { runtime } = renderSetsWithImageGen(makeImageGenFetch(posted, [runningJob]))
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = screen.getByTestId('entity-card-set_001')
  await waitFor(() => expect(within(card).getByTestId('media-busy')).toHaveAttribute('data-busy', 'true'))
  for (const [view, actionId] of [
    ['堪景图', 'gen-image-set_001'],
    ['俯视图', 'gen-top-view-set_001'],
    ['多视角', 'gen-multi-view-set_001'],
  ] as const) {
    fireEvent.click(within(card).getByRole('tab', { name: view }))
    expect(within(card).getByTestId(actionId)).toBeDisabled()
    expect(within(card).getByRole('button', { name: '编辑' })).toBeEnabled()
    const menu = await openImageActions(card)
    expect(menu.getByRole('menuitem', { name: '高级生成' })).toHaveAttribute('aria-disabled', 'true')
    expect(menu.getByRole('menuitem', { name: `上传${view}` })).toHaveAttribute('aria-disabled', 'true')
    expect(menu.getByRole('menuitem', { name: `删除${view}` })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  }
  expect(posted).toHaveLength(0)
  expect(runtime.entityStore.getSet('set_001')).toMatchObject({
    imageAssetId: 'asset_main',
    topViewAssetId: 'asset_top',
    multiViewAssetId: 'asset_multi',
  })
})

test('总览展示布景卡片与统计徽章，新建布景保存后才出现在列表', async () => {
  const { runtime, container } = renderWithRuntime(<SetsView />)
  expect(await screen.findByText('旧货码头')).toBeInTheDocument()
  expect(screen.getByText('茶馆后门')).toBeInTheDocument()
  // 统计徽章(纯数字,单位由图标表达):旧货码头 2 场 1 人;茶馆后门 1 场 0 人。
  const dockCard = screen.getByTestId('entity-card-set_001')
  expect(within(dockCard).getAllByText('2')).toHaveLength(1)
  expect(within(dockCard).getAllByText('1')).toHaveLength(1)
  const teaCard = screen.getByTestId('entity-card-set_002')
  expect(within(teaCard).getAllByText('1')).toHaveLength(1)
  expect(within(teaCard).getAllByText('0')).toHaveLength(1)
  // 描述兜底文案
  expect(screen.getAllByText('暂无布景描述…').length).toBeGreaterThan(0)
  // 布景空图占位不显示边框。
  const card = screen.getByTestId('entity-card-set_001')
  const placeholder = card.querySelector('[data-placeholder-variant="icon"]')
  expect(placeholder).toBeInTheDocument()
  expect(placeholder).not.toHaveClass('border-dashed')

  fireEvent.click(screen.getByRole('button', { name: '新建布景' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(runtime.entityStore.getSets()).toHaveLength(2)
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(2)
  expect(within(drawer).queryByLabelText('布景分组')).not.toBeInTheDocument()
  fireEvent.change(within(drawer).getByLabelText('布景名称'), { target: { value: '雨夜码头' } })
  fireEvent.change(within(drawer).getByLabelText('布景描述'), { target: { value: '靠海的旧码头' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))

  expect(await screen.findByText('雨夜码头')).toBeInTheDocument()
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(3)
  const sets = runtime.entityStore.getSets()
  expect(sets).toHaveLength(3)
  expect(sets[2]).toMatchObject({ name: '雨夜码头', description: '靠海的旧码头' })
})

test('取消新建布景不会创建空白卡片', async () => {
  const { runtime, container } = renderWithRuntime(<SetsView />)
  await screen.findByText('旧货码头')
  fireEvent.click(screen.getByRole('button', { name: '新建布景' }))
  await screen.findByTestId('entity-edit-drawer')
  fireEvent.click(document.querySelector('[data-slot="sheet-overlay"]')!)

  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  expect(runtime.entityStore.getSets()).toHaveLength(2)
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(2)
})

test('无图布景显示占位图标，上传主图后自动替换', async () => {
  const { runtime } = renderWithRuntime(<SetsView />)
  await screen.findByText('旧货码头')
  const card = screen.getByTestId('entity-card-set_001')
  expect(card.querySelector('[data-placeholder-variant="icon"] svg[aria-hidden="true"]')).toBeInTheDocument()
  expect(within(card).queryByText('上传堪景图')).not.toBeInTheDocument()

  fireEvent.change(screen.getByTestId('avatar-input-set_001'), {
    target: { files: [new File(['x'], 'dock.png', { type: 'image/png' })] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getSet('set_001')?.imageAssetId).toBe('asset_test')
  })
  expect(card.querySelector('[data-placeholder-variant="icon"]')).not.toBeInTheDocument()
  expect(await within(card).findByRole('img', { name: '旧货码头' })).toHaveAttribute(
    'src',
    '/api/assets/asset_test',
  )
})

test('上传替换布景主图时清除旧俯视图与多视角', async () => {
  const { runtime } = renderWithRuntime(<SetsView />)
  await screen.findByText('旧货码头')
  const set = runtime.entityStore.getSet('set_001')!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_old_main',
      topViewAssetId: 'asset_old_top',
      multiViewAssetId: 'asset_old_multi',
    })
  })
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'matou.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-set_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const matou = runtime.entityStore.getSets().find((l) => l.id === 'set_001')
    expect(matou?.imageAssetId).toBe('asset_test')
    expect(matou?.topViewAssetId).toBeUndefined()
    expect(matou?.multiViewAssetId).toBeUndefined()
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'set_image')
  const image = await screen.findByRole('img', { name: '旧货码头' })
  expect(image).toHaveAttribute('src', '/api/assets/asset_test')
  // 未上传的茶馆后门仍显示占位图标。
  const chaguanCard = screen.getByTestId('entity-card-set_002')
  expect(within(chaguanCard).queryByRole('img', { name: '茶馆后门' })).not.toBeInTheDocument()
  expect(chaguanCard.querySelector('[data-placeholder-variant="icon"] svg[aria-hidden="true"]')).toBeInTheDocument()
})

test('编辑按钮打开布景抽屉，分组字段可编辑并保存', async () => {
  const { runtime } = renderWithRuntime(<SetsView />)
  const card = await screen.findByTestId('entity-card-set_001')
  expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('布景名称')).toHaveValue('旧货码头')
  expect(within(drawer).queryByText('关系')).not.toBeInTheDocument()
  expect(within(drawer).queryByRole('combobox', { name: '对方布景' })).not.toBeInTheDocument()

  const groupInput = within(drawer).getByLabelText('布景分组')
  fireEvent.change(groupInput, { target: { value: '城外' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))
  await waitFor(() => {
    const matou = runtime.entityStore.getSets().find((l) => l.id === 'set_001')
    expect(matou?.groupName).toBe('城外')
  })
})

test('布景清单 tab 渲染语义表格，编辑动作打开布景抽屉', async () => {
  const { runtime } = renderWithRuntime(<SetsView />)
  await screen.findByText('旧货码头')
  // 布景页的关系图谱已被清单取代（关系图谱仍保留在角色页）。
  expect(screen.queryByRole('tab', { name: '关系图谱' })).toBeNull()

  // 给茶馆后门补一条真实描述，清单应展示它而不是兜底文案。
  act(() => {
    const teaHouse = runtime.entityStore.getSet('set_002')!
    runtime.entityStore.upsertSet({ ...teaHouse, description: '霓虹灯下的窄巷' })
  })

  fireEvent.click(screen.getByRole('tab', { name: '布景清单' }))
  const table = screen.getByRole('table')
  expect(within(table).getByText('旧货码头')).toBeInTheDocument()
  expect(within(table).getByText('茶馆后门')).toBeInTheDocument()
  expect(within(table).getByText('霓虹灯下的窄巷')).toBeInTheDocument()
  // 两颗种子布景都无分组 → 未分组兜底；旧货码头无描述 → 描述兜底。
  expect(within(table).getAllByText('未分组')).toHaveLength(2)
  expect(within(table).getByText('暂无布景描述…')).toBeInTheDocument()
  // 分类列头用地道措辞「分组」。
  expect(screen.getByRole('columnheader', { name: '分组' })).toBeInTheDocument()

  fireEvent.click(within(table).getByRole('button', { name: '编辑茶馆后门' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('布景名称')).toHaveValue('茶馆后门')
})

/** 造一集：只含一个场景，并把场景挂到指定布景。 */
function seedEpisodeAtSet(
  runtime: ReturnType<typeof createTestRuntime>,
  title: string,
  setId: SetId,
) {
  const episodeId = createEpisode(runtime.session, { title })
  const heading = runtime.session
    .getEpisodeBlocks(episodeId)
    .find((block) => block.type === 'sceneHeading')
  if (heading?.type !== 'sceneHeading') throw new Error('episode has no scene')
  runtime.session.setSceneSetRef(heading.sceneId, setId)
  return episodeId
}

test('按剧集筛选布景总览，并与布景清单共享筛选', async () => {
  const runtime = createTestRuntime()
  seedEpisodeAtSet(runtime, '第二集', 'set_002' as SetId)
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <SetsView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('旧货码头')
  expect(screen.getByTestId('entity-card-set_001')).toBeInTheDocument()
  expect(screen.getByTestId('entity-card-set_002')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const option = await screen.findByRole('option', { name: '第二集' })
  fireEvent.mouseMove(option)
  fireEvent.click(option)

  await waitFor(() =>
    expect(screen.queryByTestId('entity-card-set_001')).not.toBeInTheDocument(),
  )
  expect(screen.getByTestId('entity-card-set_002')).toBeInTheDocument()

  // 切到清单，筛选状态保持。
  fireEvent.click(screen.getByRole('tab', { name: '布景清单' }))
  const table = screen.getByRole('table')
  expect(within(table).getByText('茶馆后门')).toBeInTheDocument()
  expect(within(table).queryByText('旧货码头')).not.toBeInTheDocument()
})

test('筛选到没有布景的剧集时总览与清单都显示空状态', async () => {
  const runtime = createTestRuntime()
  createEpisode(runtime.session, { title: '空集' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <SetsView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('旧货码头')
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const empty = await screen.findByRole('option', { name: '空集' })
  fireEvent.mouseMove(empty)
  fireEvent.click(empty)

  expect(await screen.findByText('《空集》暂无布景')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '布景清单' }))
  expect(await screen.findByText('《空集》暂无布景')).toBeInTheDocument()
})
