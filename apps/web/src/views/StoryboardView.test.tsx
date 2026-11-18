import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { EpisodeId, SceneId } from '@dreamloom/script-core'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { StoryboardView } from './StoryboardView.js'

afterEach(cleanup)

vi.mock('@dreamloom/script-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dreamloom/script-react')>()
  return {
    ...actual,
    useScriptProjection: () => ({
      scenes: [
        {
          sceneId: 'scene_warehouse',
          order: 0,
          intExt: 'INT',
          locationName: '旧仓库',
          headingText: '内景 旧仓库 夜',
          timeOfDay: '夜',
        },
      ],
    }),
  }
})

test('点击自动分镜后向 Agent 提交当前场次的创作意图,不指定内部 Skill 或工具', () => {
  const episodeId = 'episode_dark_river' as EpisodeId
  const session = {
    getShotsByScene: () => [],
    getEpisodeTitle: () => '暗河',
    getContentLanguage: () => 'zh-CN',
    subscribe: () => () => {},
  }
  const runtime = {
    session,
    entityStore: undefined,
    assetStore: { url: () => null },
  } as unknown as AppRuntime
  let submittedPrompt: string | undefined
  const onPrompt = (event: Event) => {
    submittedPrompt = (event as CustomEvent<string>).detail
  }
  window.addEventListener('dreamloom:agent-prompt', onPrompt)

  try {
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <StoryboardView episodeId={episodeId} />
      </AppRuntimeContext.Provider>,
    )

    const button = screen.getByRole('button', { name: '自动分镜' })
    expect(button).toBeEnabled()
    fireEvent.click(button)

    expect(submittedPrompt).toContain('自动分镜')
    expect(submittedPrompt).toContain('episode_dark_river')
    expect(submittedPrompt).toContain('scene_warehouse')
    expect(submittedPrompt).toContain('暗河')
    expect(submittedPrompt).toContain('内景 旧仓库 夜')
    expect(submittedPrompt).toContain('主要角色')
    expect(submittedPrompt).toContain('背景角色')
    expect(submittedPrompt).toContain('剧情、场地和时间')
    expect(submittedPrompt).toContain('明确无人的镜头不强行添加角色')
    expect(submittedPrompt).not.toContain('storyboarding')
    expect(submittedPrompt).not.toContain('read_script')
    expect(submittedPrompt).not.toContain('保留已有实质镜头')
    expect(submittedPrompt).not.toContain('不生成图片或视频')
  } finally {
    window.removeEventListener('dreamloom:agent-prompt', onPrompt)
  }
})

test('自动分镜提示词跟随剧本语言,而不是 UI 语言', () => {
  const episodeId = 'episode_dark_river' as EpisodeId
  const session = {
    getShotsByScene: () => [],
    getEpisodeTitle: () => 'Dark River',
    getContentLanguage: () => 'en',
    subscribe: () => () => {},
  }
  const runtime = {
    session,
    entityStore: undefined,
    assetStore: { url: () => null },
  } as unknown as AppRuntime
  let submittedPrompt: string | undefined
  const onPrompt = (event: Event) => {
    submittedPrompt = (event as CustomEvent<string>).detail
  }
  window.addEventListener('dreamloom:agent-prompt', onPrompt)

  try {
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <StoryboardView episodeId={episodeId} />
      </AppRuntimeContext.Provider>,
    )

    // UI 仍是中文,按钮名是中文;只有发给 Agent 的创作指令应切到英文。
    fireEvent.click(screen.getByRole('button', { name: '自动分镜' }))

    expect(submittedPrompt).toContain('Storyboard episode "Dark River"')
    expect(submittedPrompt).toContain('For every shot description')
    expect(submittedPrompt).toContain('episode_dark_river')
    expect(submittedPrompt).toContain('scene_warehouse')
    expect(submittedPrompt).not.toContain('请为剧集')
  } finally {
    window.removeEventListener('dreamloom:agent-prompt', onPrompt)
  }
})
