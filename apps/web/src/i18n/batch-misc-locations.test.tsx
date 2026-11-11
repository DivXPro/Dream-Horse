import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getI18n, initI18n } from './index.js'
import { UiError } from './ui-error.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { LocationsView } from '../views/LocationsView.js'

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

const { gridItems } = vi.hoisted(() => ({
  gridItems: { current: [] as { topView?: { onGenerate?: () => void } }[] },
}))
vi.mock('../components/EntityCardGrid.js', () => ({
  EntityCardGrid: (props: { items: { topView?: { onGenerate?: () => void } }[] }) => {
    gridItems.current = props.items
    return (
      <button
        type="button"
        data-testid="trigger-topview"
        onClick={() => props.items[0]?.topView?.onGenerate?.()}
      >
        generate top view
      </button>
    )
  },
}))

vi.mock('../imagegen/useImageGenJobs.js', () => ({
  useImageGenJobs: () => ({
    stateForRef: () => ({}),
    createJob: async () => ({ id: 'job_1' }),
  }),
}))

// waitForImageJob 失败兜底抛 UiError('media.imageJobFailed');mock 成确定性抛错,
// 让 toast catch 的文案解析成为唯一被测路径。
vi.mock('../imagegen/waitForImageJob.js', () => ({
  waitForImageJob: async (): Promise<never> => {
    throw new UiError('media.imageJobFailed')
  },
}))

const location = {
  id: 'loc_1',
  name: 'Diner',
  imageAssetId: 'asset_1',
}

function runtimeWrapper(): ({ children }: { children: ReactNode }) => ReactNode {
  const runtime = {
    session: {
      subscribe: () => () => {},
      getEpisodeIds: () => [],
      getEpisodeTitle: () => undefined,
      getProductionSettings: () => ({ artStyle: undefined }),
    },
    entityStore: {
      subscribe: () => () => {},
      getLocations: () => [location],
      getLocation: () => undefined,
      upsertLocation: () => {},
    },
    assetStore: { url: () => null },
    imageGen: { baseUrl: 'http://localhost' },
  } as unknown as AppRuntime
  return function Wrapper({ children }: { children: ReactNode }) {
    return <AppRuntimeContext.Provider value={runtime}>{children}</AppRuntimeContext.Provider>
  }
}

describe('LocationsView 生图 toast 经 errorText 解析(UiError 回归)', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
    toastError.mockClear()
  })

  test('en:waitForImageJob 失败时 toast 显示英文而非裸 i18n key', async () => {
    await getI18n().changeLanguage('en')
    render(<LocationsView />, { wrapper: runtimeWrapper() })
    expect(gridItems.current[0]?.topView).toBeDefined()
    fireEvent.click(screen.getByTestId('trigger-topview'))
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    const [title, options] = toastError.mock.calls[0] as [string, { description?: string }]
    expect(title).toBe('Failed to submit the top-view generation job')
    expect(options.description).toBe('Image generation failed')
    expect(String(options.description)).not.toContain('media.imageJobFailed')
  })

  test('zh-CN:同一路径回验原中文兜底文案', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<LocationsView />, { wrapper: runtimeWrapper() })
    fireEvent.click(screen.getByTestId('trigger-topview'))
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    const [title, options] = toastError.mock.calls[0] as [string, { description?: string }]
    expect(title).toBe('俯视图生成任务提交失败')
    expect(options.description).toBe('图片生成失败')
  })
})
