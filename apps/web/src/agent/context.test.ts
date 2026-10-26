import { describe, expect, test } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import type { AppRoute } from '../router.js'
import { buildAgentContext } from './context.js'

function makeRuntime(): AppRuntime {
  return {
    workspaceId: 'workspace_dreamloom',
    session: createWorkspaceSession(seedFeatureFilm()),
    entityStore: undefined as never,
    assetStore: undefined as never,
    persistence: undefined as never,
  }
}

const rt = makeRuntime()

describe('buildAgentContext', () => {
  test('写作视图:剧集标题 + 场景定位', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', sceneId: 'scene_001' }
    const ctx = buildAgentContext(rt, route)
    expect(ctx).toContain('「写作」视图')
    expect(ctx).toContain('《暗河》')
    expect(ctx).toContain('内景. 旧货码头 - 夜')
  })

  test('写作视图:分页模式标注', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', view: 'paged' }
    expect(buildAgentContext(rt, route)).toContain('分页模式')
  })

  test('写作视图:无剧集时给兜底文案', () => {
    const route: AppRoute = { name: 'script' }
    expect(buildAgentContext(rt, route)).toContain('尚未选择剧集')
  })

  test('人物/场地视图:说明可维护的内容', () => {
    expect(buildAgentContext(rt, { name: 'characters' })).toContain('「人物」视图')
    expect(buildAgentContext(rt, { name: 'locations' })).toContain('「场地」视图')
  })

  test('世界观视图:说明正在维护可读取和修改的设定条目', () => {
    const route: AppRoute = { name: 'worldview', workspaceId: 'workspace_dreamloom' }
    const ctx = buildAgentContext(rt, route)
    expect(ctx).toContain('「世界观」视图')
    expect(ctx).toBe('用户正在「世界观」视图维护世界观设定(可读取、修改条目)')
  })

  test('非工作区视图:提供可读上下文', () => {
    expect(buildAgentContext(rt, { name: 'home' })).toBe('用户正在首页')
    expect(buildAgentContext(rt, { name: 'scripts' })).toBe('用户正在浏览剧本目录')
    expect(buildAgentContext(rt, { name: 'media' })).toBe('用户正在浏览媒体集')
    expect(buildAgentContext(rt, { name: 'stageGlobal' })).toBe('用户正在浏览全局 3D 场景库')
    expect(buildAgentContext(rt, { name: 'stageWorkspace' })).toBe('用户正在浏览工作区 3D 场景')
    expect(buildAgentContext(rt, { name: 'stageEditor', sceneId: 'scene_001' })).toBe('用户正在编辑 3D 场景')
  })

  test('分镜视图:剧集 + 表格页签', () => {
    const route: AppRoute = { name: 'storyboard', episodeId: 'episode_001', tab: 'table' }
    const ctx = buildAgentContext(rt, route)
    expect(ctx).toContain('《暗河》')
    expect(ctx).toContain('表格分镜')
  })

  test('未知场景 id 时回退为场景号,不报错', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', sceneId: 'scene_nope' }
    expect(buildAgentContext(rt, route)).toContain('scene_nope')
  })
})
