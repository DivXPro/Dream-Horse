import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createDramaSession, type EpisodeId, type SceneId, type Shot } from '@dreamloom/script-core'
import { AppRuntimeContext } from '../runtime.js'
import type { AgentPromptRequest } from '../agent/prompt-request.js'
import { StoryboardView } from './StoryboardView.js'
import { StoryboardCanvasView } from './StoryboardCanvasView.js'
import { createTestRuntime } from '../../test/helpers.js'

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
          setName: '旧仓库',
          headingText: '内景 旧仓库 夜',
          timeOfDay: '夜',
        },
      ],
    }),
  }
})

test('画布原地显示 Agent 提交的分镜描述，失焦不产生本地写入', async () => {
  const runtime = createTestRuntime()
  const { session } = runtime
  const shot: Shot = {
    id: 'shot_warehouse' as Shot['id'],
    episodeId: 'episode_dark_river' as EpisodeId,
    sceneId: 'scene_warehouse' as SceneId,
    order: 0,
    description: '旧分镜描述',
    createdAt: 0,
  }
  session.upsertShot(shot)
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <StoryboardCanvasView episodeId={shot.episodeId} sceneId={shot.sceneId} focusShotId={null} />
    </AppRuntimeContext.Provider>,
  )
  const editor = screen.getByRole('textbox')
  expect(editor).toHaveTextContent('旧分镜描述')

  const remote = createDramaSession()
  remote.importUpdate(session.exportUpdate())
  const baseVersion = remote.getVersionBytes()
  remote.upsertShot({ ...shot, description: 'Agent 改写后的分镜描述' })
  const update = remote.exportUpdateFrom(baseVersion)
  act(() => { session.importBatch([update]) })

  expect(session.getShot(shot.id)?.description).toBe('Agent 改写后的分镜描述')
  expect(screen.getByRole('textbox')).toBe(editor)
  await waitFor(() => expect(editor).toHaveTextContent('Agent 改写后的分镜描述'))

  const version = session.getVersionBytes()
  fireEvent.focus(editor)
  fireEvent.blur(editor)
  expect(session.getVersionBytes()).toEqual(version)
})

test('点击自动分镜后向 Agent 提交当前场次的创作意图,不指定内部 Skill 或工具', () => {
  const episodeId = 'episode_dark_river' as EpisodeId
  const runtime = createTestRuntime()
  vi.spyOn(runtime.session, 'getContentLanguage').mockReturnValue('zh-CN')
  let submittedPrompt: AgentPromptRequest | undefined
  const onPrompt = (event: Event) => {
    submittedPrompt = (event as CustomEvent<AgentPromptRequest>).detail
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

    expect(submittedPrompt?.text).toBe('自动分镜')
    expect(submittedPrompt?.text).not.toContain('episode_dark_river')
    expect(submittedPrompt?.text).not.toContain('scene_warehouse')
    expect(submittedPrompt?.text).not.toContain('暗河')
    expect(submittedPrompt?.text).not.toContain('内景 旧仓库 夜')
    expect(submittedPrompt?.textAfterResources).toContain('主要角色')
    expect(submittedPrompt?.textAfterResources).toContain('背景角色')
    expect(submittedPrompt?.textAfterResources).toContain('剧情、布景和时间')
    expect(submittedPrompt?.textAfterResources).toContain('明确无人的镜头不强行添加角色')
    expect(submittedPrompt?.textAfterResources).not.toContain('episode_dark_river')
    expect(submittedPrompt?.textAfterResources).not.toContain('scene_warehouse')
    expect(submittedPrompt?.text).not.toContain('storyboarding')
    expect(submittedPrompt?.text).not.toContain('read_script')
    expect(submittedPrompt?.text).not.toContain('保留已有实质镜头')
    expect(submittedPrompt?.text).not.toContain('不生成图片或视频')
    expect(submittedPrompt?.resourceParts).toEqual([
      {
        type: 'data-resource-ref',
        data: {
          role: 'context',
          groupId: 'auto-storyboard:scene_warehouse',
          ref: {
            v: 1,
            kind: 'storyboard',
            id: 'scene_warehouse',
            episodeId: 'episode_dark_river',
            sceneId: 'scene_warehouse',
            snapshot: { label: '分镜板 1' },
          },
        },
      },
    ])
  } finally {
    window.removeEventListener('dreamloom:agent-prompt', onPrompt)
  }
})

test('自动分镜提示词跟随剧本语言,而不是 UI 语言', () => {
  const episodeId = 'episode_dark_river' as EpisodeId
  const runtime = createTestRuntime()
  vi.spyOn(runtime.session, 'getContentLanguage').mockReturnValue('en')
  let submittedPrompt: AgentPromptRequest | undefined
  const onPrompt = (event: Event) => {
    submittedPrompt = (event as CustomEvent<AgentPromptRequest>).detail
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

    expect(submittedPrompt?.text).toBe('Auto storyboard ')
    expect(submittedPrompt?.textAfterResources).toContain('For every shot description')
    expect(submittedPrompt?.textAfterResources).not.toContain('episode_dark_river')
    expect(submittedPrompt?.textAfterResources).not.toContain('scene_warehouse')
    expect(submittedPrompt?.resourceParts?.[0]?.data.ref).toMatchObject({
      kind: 'storyboard',
      id: 'scene_warehouse',
      episodeId: 'episode_dark_river',
      sceneId: 'scene_warehouse',
    })
  } finally {
    window.removeEventListener('dreamloom:agent-prompt', onPrompt)
  }
})
