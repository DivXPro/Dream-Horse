import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Shot } from '@dreamloom/script-core'
import { getI18n, initI18n } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { errorText, UiError } from './ui-error.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { CreateDramaDialog } from '../components/CreateDramaDialog.js'
import { RenameDramaDialog } from '../components/RenameDramaDialog.js'
import { ThemeToggle } from '../components/ThemeToggle.js'
import { SecretInput } from '../components/SecretInput.js'
import { GenErrorAlert } from '../components/GenErrorAlert.js'
import { RelationGraph } from '../components/RelationGraph.js'
import { InputClear } from '../components/ui/input-clear.js'
import { VideoGenDialog } from '../components/VideoGenDialog.js'
import { ShotSettingsPopover, FIELDS } from '../components/ShotSettingsPopover.js'
import { StageInspector } from '../stage/components/StageInspector.js'
import type { CameraStudioSnapshot } from '../stage/useCameraStudioSnapshot.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'
import type { ImageGenJobDto } from '../imagegen/api.js'
import type { VideoBrief } from '../videogen/brief.js'
import { PortalView } from '../views/PortalView.js'

vi.mock('@dreamloom/script-react', () => ({
  useScriptProjection: () => ({ scenes: [] }),
}))

function interpolationVars(template: string): string[] {
  return [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]!).sort()
}

function assertSameInterpolationVars(zh: unknown, enValue: unknown, path: string): void {
  if (typeof zh === 'string' && typeof enValue === 'string') {
    expect(interpolationVars(enValue), `${path} 插值变量集合必须与 zh 一致`).toEqual(
      interpolationVars(zh),
    )
    return
  }
  if (Array.isArray(zh) || Array.isArray(enValue)) {
    expect(Array.isArray(enValue) && Array.isArray(zh), `${path} 数组/对象类型必须一致`).toBe(true)
    if (!Array.isArray(zh) || !Array.isArray(enValue)) return
    expect(enValue.length, `${path} 数组长度必须一致`).toBe(zh.length)
    zh.forEach((item, index) =>
      assertSameInterpolationVars(item, enValue[index], `${path}[${index}]`),
    )
    return
  }
  if (zh && enValue && typeof zh === 'object' && typeof enValue === 'object') {
    for (const key of Object.keys(zh)) {
      assertSameInterpolationVars(
        (zh as Record<string, unknown>)[key],
        (enValue as Record<string, unknown>)[key],
        `${path}.${key}`,
      )
    }
    return
  }
  throw new Error(`语言包结构不一致:${path}`)
}

const shot = {
  id: 'shot_1',
  episodeId: 'episode_1',
  sceneId: 'scene_1',
  order: 0,
  description: '推开门',
  movement: '推',
  mentions: [],
} as unknown as Shot

const brief: VideoBrief = {
  shotDescription: '',
  camera: {},
  characters: [],
  set: null,
}

function runtimeWrapper(): ({ children }: { children: ReactNode }) => ReactNode {
  const runtime = {
    session: {
      getShotsByScene: () => [],
      getEpisodeTitle: () => '',
      subscribe: () => () => {},
    },
    entityStore: {},
    assetStore: { url: () => null },
  } as unknown as AppRuntime
  return function Wrapper({ children }: { children: ReactNode }) {
    return <AppRuntimeContext.Provider value={runtime}>{children}</AppRuntimeContext.Provider>
  }
}

const drama = { id: 'drama_1', name: 'Test Drama', createdAt: new Date(2026, 10, 3).getTime() }

function renderPortal() {
  return render(
    <PortalView
      mode="dramas"
      dramas={[drama]}
      loading={false}
      error={null}
      onOpenDrama={() => {}}
      onNewDrama={() => {}}
      onRetry={() => {}}
      onDramaUpdated={() => {}}
      onEditDramaLanguage={() => {}}
      onDramaDeleted={() => {}}
    />,
  )
}

describe('batch B6 misc i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
  })

  test('en:CreateDramaDialog 渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<CreateDramaDialog open onOpenChange={() => {}} onCreated={() => {}} />)
    expect(screen.getByText('New project')).toBeInTheDocument()
    expect(
      screen.getByText('Choose a project type and enter its basic details.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Project name')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. Rainy Night Convenience Store')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveTextContent('English')
    expect(screen.getByRole('button', { name: 'Series' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Film' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Interactive film game' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument()
  })

  test('zh-CN:CreateDramaDialog 回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<CreateDramaDialog open onOpenChange={() => {}} onCreated={() => {}} />)
    expect(screen.getByText('新建项目')).toBeInTheDocument()
    expect(screen.getByText('选择项目类型并填写基本信息。')).toBeInTheDocument()
    expect(screen.getByText('项目名称')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('例如：雨夜便利店')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '语言' })).toHaveTextContent('简体中文')
    expect(screen.getByRole('button', { name: '剧集' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '电影' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '互动影游' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '下一步' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '创建并进入' })).not.toBeInTheDocument()
  })

  test('CreateDramaDialog saves the chosen language and default style', async () => {
    await getI18n().changeLanguage('en')
    const drama = { id: 'train', name: 'Le train de nuit', medium: 'series', primaryLanguage: 'fr', createdAt: 1 }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).includes('/art-styles')
        ? new Response(JSON.stringify({
          styles: [{
            id: 'style-custom',
            name: 'Ink wash',
            description: 'Wet ink edges',
            referenceImage: 'production/styles/custom.webp',
            archived: false,
          }],
        }))
        : new Response(JSON.stringify(drama), { status: 201 }),
    )
    try {
      const user = userEvent.setup()
      const onCreated = vi.fn()
      render(<CreateDramaDialog open onOpenChange={() => {}} onCreated={onCreated} />)
      await user.type(screen.getByRole('textbox', { name: 'Project name' }), drama.name)
      await user.click(screen.getByRole('combobox', { name: 'Language' }))
      await user.click(await screen.findByRole('option', { name: 'Français' }))
      await user.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('group', { name: 'Visual style' })).toBeInTheDocument()
      expect(screen.queryByText('No style')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'No style' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.getByRole('textbox', { name: 'Project name' })).toHaveValue(drama.name)
      await user.click(screen.getByRole('button', { name: 'Next' }))

      const styleCard = await screen.findByRole('button', { name: /Ink wash/ })
      expect(document.querySelector('img[src$="production/styles/custom.webp"]')).not.toBeNull()
      await user.click(styleCard)
      expect(styleCard).toHaveAttribute('aria-pressed', 'true')
      await user.click(screen.getByRole('button', { name: 'Create & open' }))

      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(drama))
      const [, request] = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
      expect(JSON.parse(String(request?.body))).toMatchObject({
        name: drama.name, primaryLanguage: 'fr', artStyle: 'style-custom', initialEpisodeTitle: 'Épisode 1',
      })
    } finally {
      fetchMock.mockRestore()
    }
  })

  test('en:RenameDramaDialog 渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<RenameDramaDialog drama={drama} onOpenChange={() => {}} onRenamed={() => {}} />)
    expect(screen.getByText('Rename project')).toBeInTheDocument()
    expect(
      screen.getByText('Change the name shown in the project library.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  test('en:ThemeToggle aria 与菜单项渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<ThemeToggle />)
    expect(screen.getByTestId('theme-toggle')).toHaveAccessibleName('Toggle theme')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(await screen.findByRole('menuitemradio', { name: 'Light' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: 'Dark' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toBeInTheDocument()
  })

  test('zh-CN:ThemeToggle 回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<ThemeToggle />)
    expect(screen.getByTestId('theme-toggle')).toHaveAccessibleName('切换主题')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(await screen.findByRole('menuitemradio', { name: '浅色' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: '深色' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: '跟随系统' })).toBeInTheDocument()
  })

  test('en:SecretInput 显隐按钮可访问名渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<SecretInput value="sk-1" onValueChange={() => {}} label="Kling" />)
    expect(screen.getByLabelText('Kling API Key')).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Show Kling API Key' })
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide Kling API Key' })).toBeInTheDocument()
  })

  test('en:SecretInput masked 态文案渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<SecretInput value="" onValueChange={() => {}} label="Kling" masked />)
    expect(
      screen.getByRole('button', { name: 'Saved keys cannot be revealed' }),
    ).toBeInTheDocument()
  })

  test('zh-CN:SecretInput masked 态回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<SecretInput value="" onValueChange={() => {}} label="Kling" masked />)
    expect(screen.getByRole('button', { name: '已保存的 Key 无法回显' })).toBeInTheDocument()
  })

  test('en:GenErrorAlert 重试按钮渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<GenErrorAlert title="Generation failed" message="boom" onRetry={() => {}} />)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  test('en:RelationGraph 图谱 aria-label 渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(
      <RelationGraph
        nodes={[{ id: 'c1', name: 'Alice' }]}
        edges={[]}
        onNodeClick={() => {}}
      />,
    )
    expect(screen.getByRole('img', { name: 'Relation graph' })).toBeInTheDocument()
  })

  test('zh-CN:RelationGraph 回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(
      <RelationGraph
        nodes={[{ id: 'c1', name: 'Alice' }]}
        edges={[]}
        onNodeClick={() => {}}
      />,
    )
    expect(screen.getByRole('img', { name: '关系图谱' })).toBeInTheDocument()
  })

  test('en:InputClear 清空按钮兜底 aria-label 渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<InputClear value="abc" onChange={() => {}} aria-label="Search" />)
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  })

  test('zh-CN:InputClear 清空按钮兜底回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    render(<InputClear value="abc" onChange={() => {}} aria-label="搜索" />)
    expect(screen.getByRole('button', { name: '清空' })).toBeInTheDocument()
  })

  test('waitForImageJob 失败兜底抛 UiError(media.imageJobFailed)', async () => {
    const failedJob = {
      id: 'job_1',
      status: 'failed',
      error: null,
      assetIds: null,
    } as unknown as ImageGenJobDto
    const err = await waitForImageJob(
      { baseUrl: 'http://localhost', dramaId: 'd1' },
      failedJob,
    ).catch((cause: unknown) => cause)
    expect(err).toBeInstanceOf(UiError)
    expect((err as UiError).i18nKey).toBe('media.imageJobFailed')
    await getI18n().changeLanguage('en')
    expect(errorText(err, getI18n().t)).toBe('Image generation failed')
  })

  test('waitForImageJob 服务端 message 逐字透传(普通 Error)', async () => {
    const failedJob = {
      id: 'job_1',
      status: 'failed',
      error: { code: 'provider_error', message: 'provider exploded' },
      assetIds: null,
    } as unknown as ImageGenJobDto
    const err = await waitForImageJob(
      { baseUrl: 'http://localhost', dramaId: 'd1' },
      failedJob,
    ).catch((cause: unknown) => cause)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(UiError)
    expect((err as Error).message).toBe('provider exploded')
  })

  test('PortalView 创建日期跟随界面语言(parked minor 修复)', async () => {
    await getI18n().changeLanguage('en')
    const enDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(
      drama.createdAt,
    )
    renderPortal()
    expect(screen.getByText(`Created ${enDate}`)).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('zh-CN'))
    const zhDate = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(
      drama.createdAt,
    )
    expect(screen.getByText(`创建于 ${zhDate}`)).toBeInTheDocument()
  })

  test('VideoGenDialog 打开期间切语言会重播 prompt 种子(parked minor 修复)', async () => {
    render(
      <VideoGenDialog
        open
        onOpenChange={() => {}}
        shot={shot}
        brief={brief}
        providers={[]}
        defaultProvider={null}
        onGenerate={async () => {}}
      />,
      { wrapper: runtimeWrapper() },
    )
    const prompt = screen.getByLabelText('提示词')
    expect(prompt).toHaveValue('推镜头：推开门')
    await act(() => getI18n().changeLanguage('en'))
    expect(screen.getByLabelText('Prompt')).toHaveValue('推 shot: 推开门')
  })

  test('ShotSettingsPopover option 数组与 locale optionLabel 数组等长同序(index-pinning)', () => {
    for (const field of FIELDS) {
      const zhOptions = zhCN.storyboard.shotSettings.options[field.key] as unknown as string[]
      const enOptions = en.storyboard.shotSettings.options[field.key] as unknown as string[]
      // zh 标签与落库值逐字一致(同一数组),en 标签按同序对齐。
      expect(zhOptions, `${field.key} zh 标签必须等于落库选项`).toEqual([...field.options])
      expect(enOptions, `${field.key} en 标签必须与组件选项等长同序`).toHaveLength(
        field.options.length,
      )
    }
  })

  test('storyboard.card.generateVideo 死 key 已从两个语言包移除', () => {
    expect('generateVideo' in (zhCN.storyboard.card as object)).toBe(false)
    expect('generateVideo' in (en.storyboard.card as object)).toBe(false)
  })

  test('en:StageInspector 空选择态渲染英文(B5b 漏迁文件,收尾补迁)', async () => {
    await getI18n().changeLanguage('en')
    const snapshot = {
      selectedObjectIds: [],
      objects: [],
      error: null,
      version: 0,
      refresh: () => {},
    } as unknown as CameraStudioSnapshot
    render(<StageInspector api={{} as never} snapshot={snapshot} storage={{} as never} />)
    expect(screen.getByRole('complementary', { name: 'Scene inspector' })).toBeInTheDocument()
    expect(screen.getByText('Inspector')).toBeInTheDocument()
    expect(screen.getByText('No object selected')).toBeInTheDocument()
    expect(
      screen.getByText('Select a model to edit its material and keyframes.'),
    ).toBeInTheDocument()
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(全树)', () => {
    assertSameInterpolationVars(zhCN, en, 'root')
  })
})
