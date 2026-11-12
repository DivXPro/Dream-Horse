import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Shot } from '@dreamloom/script-core'
import { getI18n, initI18n } from './index.js'
import { registerHostScriptLabels } from '../script-labels.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { VideoGenDialog } from '../components/VideoGenDialog.js'
import { PortalView } from '../views/PortalView.js'
import { ShotTableView } from '../views/ShotTableView.js'
import { StoryboardView } from '../views/StoryboardView.js'
import { StoryboardPage } from '../views/StoryboardPage.js'
import type { VideoBrief } from '../videogen/brief.js'

let mockScenes: unknown[] = []
vi.mock('@dreamloom/script-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dreamloom/script-react')>()
  return {
    ...actual,
    useScriptProjection: () => ({ scenes: mockScenes }),
  }
})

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
  location: null,
}

function runtimeWrapper(shots: unknown[] = []): ({ children }: { children: ReactNode }) => ReactNode {
  const runtime = {
    session: {
      getShotsByScene: () => shots,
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

function renderVideoGenDialog() {
  return render(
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
}

describe('batch B5c storyboard/media i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    location.hash = '#/dramas/dreamloom/storyboard/episode_1'
    mockScenes = []
    await initI18n()
    registerHostScriptLabels()
  })

  test('en:VideoGenDialog 标题/字段标签/按钮渲染英文', async () => {
    await getI18n().changeLanguage('en')
    renderVideoGenDialog()
    expect(screen.getByText('Generate Video')).toBeInTheDocument()
    expect(
      screen.getByText(
        'No storyboard frame yet — the video will be generated directly from the text description (text-to-video).',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Materials')).toBeInTheDocument()
    expect(screen.getByText('Prompt')).toBeInTheDocument()
    expect(screen.getByLabelText('Prompt')).toBeInTheDocument()
    expect(screen.getByText('Duration (s)')).toBeInTheDocument()
    expect(screen.getByText('Resolution')).toBeInTheDocument()
    expect(screen.getByText('Aspect ratio')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument()
  })

  test('zh-CN:VideoGenDialog 回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderVideoGenDialog()
    expect(screen.getByText('生成视频')).toBeInTheDocument()
    expect(
      screen.getByText('尚无分镜图，将按文本描述直接生成（文生视频）。'),
    ).toBeInTheDocument()
    expect(screen.getByText('材料清单')).toBeInTheDocument()
    expect(screen.getByText('提示词')).toBeInTheDocument()
    expect(screen.getByText('时长(秒)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '开始生成' })).toBeInTheDocument()
  })

  test('en:VideoGenDialog 素材徽标把落库 canonical 运镜值映射为英文标签(只改显示)', async () => {
    await getI18n().changeLanguage('en')
    const cameraBrief: VideoBrief = {
      ...brief,
      camera: { framing: '中景 (MS)', movement: '推' },
    }
    render(
      <VideoGenDialog
        open
        onOpenChange={() => {}}
        shot={shot}
        brief={cameraBrief}
        providers={[]}
        defaultProvider={null}
        onGenerate={async () => {}}
      />,
      { wrapper: runtimeWrapper() },
    )
    expect(screen.getByText('Medium shot (MS)')).toBeInTheDocument()
    expect(screen.getByText('Push in')).toBeInTheDocument()
  })

  test('en:ShotTableView 单元格把落库 canonical 值映射为英文标签(落库值不变)', async () => {
    await getI18n().changeLanguage('en')
    mockScenes = [
      {
        sceneId: 'scene_1',
        order: 0,
        intExt: 'INT',
        locationName: '旧仓库',
        headingText: '内景 旧仓库 夜',
        timeOfDay: '夜',
      },
    ]
    const shots = [
      {
        id: 'shot_1',
        episodeId: 'episode_1',
        sceneId: 'scene_1',
        order: 0,
        framing: '中景 (MS)',
        angle: '平视',
        movement: '推',
        lens: '35mm',
        description: '',
        mentions: [],
      },
      {
        // 归一化前落库的旧行（Agent 的短名）:展示层也要能认出。
        id: 'shot_2',
        episodeId: 'episode_1',
        sceneId: 'scene_1',
        order: 1,
        framing: '全景',
        description: '',
        mentions: [],
      },
    ]
    render(<ShotTableView episodeId="episode_1" onLocateShot={() => {}} />, {
      wrapper: runtimeWrapper(shots),
    })
    expect(screen.getByText('Medium shot (MS)')).toBeInTheDocument()
    expect(screen.getByText('Full shot (FS)')).toBeInTheDocument()
    expect(screen.getByText('Eye level')).toBeInTheDocument()
    expect(screen.getByText('Push in')).toBeInTheDocument()
    // 场次头的内外与时段也走展示层翻译(落库仍是 canonical 值)。
    const group = screen.getByTestId('shot-group-scene_1')
    expect(group.textContent).toContain('INT.')
    expect(group.textContent).toContain('NIGHT')
  })

  test('en:场次时段是非预设写法时也走展示层翻译(Agent 写入的「晨」等自由文本)', async () => {
    await getI18n().changeLanguage('en')
    mockScenes = [
      {
        sceneId: 'scene_02',
        order: 0,
        intExt: 'EXT',
        locationName: '天台',
        headingText: '外景. 天台 - 晨',
        timeOfDay: '晨',
      },
    ]
    render(<ShotTableView episodeId="episode_1" onLocateShot={() => {}} />, {
      wrapper: runtimeWrapper([]),
    })
    const group = screen.getByTestId('shot-group-scene_02')
    expect(group.textContent).toContain('MORNING')
    expect(group.textContent).not.toContain('晨')
  })

  test('en:ShotTableView/StoryboardView 空态渲染英文', async () => {    await getI18n().changeLanguage('en')
    const wrapper = runtimeWrapper()
    render(<ShotTableView episodeId="episode_1" onLocateShot={() => {}} />, { wrapper })
    render(<StoryboardView episodeId="episode_1" />, { wrapper })
    expect(screen.getAllByText('No scenes in this episode')).toHaveLength(2)
  })

  test('en:StoryboardPage 三个页签渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(<StoryboardPage episodeId="episode_1" />, { wrapper: runtimeWrapper() })
    expect(screen.getByRole('tab', { name: 'Board' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Canvas' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Shot Table' })).toBeInTheDocument()
  })

  test('en:PortalView 媒体集占位区块渲染英文', async () => {
    await getI18n().changeLanguage('en')
    render(
      <PortalView
        mode="media"
        dramas={[]}
        loading={false}
        error={null}
        onOpenDrama={() => {}}
        onNewDrama={() => {}}
        onBackToDramas={() => {}}
        onRetry={() => {}}
        onDramaRenamed={() => {}}
        onDramaDeleted={() => {}}
      />,
    )
    expect(screen.getByText('Media library coming soon')).toBeInTheDocument()
    expect(screen.getByText('Images')).toBeInTheDocument()
    expect(screen.getByText('Video')).toBeInTheDocument()
    expect(screen.getByText('Audio')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to all dramas' })).toBeInTheDocument()
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(storyboard/media)', () => {
    assertSameInterpolationVars(zhCN.storyboard, en.storyboard, 'storyboard')
    assertSameInterpolationVars(zhCN.media, en.media, 'media')
  })
})
