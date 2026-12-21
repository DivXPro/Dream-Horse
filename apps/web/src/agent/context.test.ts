import { describe, expect, test } from 'vitest'
import { createDramaSession, createInitialDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import type { AppRoute } from '../router.js'
import { buildAgentContext } from './context.js'

function makeRuntime(): AppRuntime {
  return {
    dramaId: 'dreamloom',
    session: createDramaSession(seedFeatureFilm()),
    entityStore: undefined as never,
    assetStore: undefined as never,
    persistence: undefined as never,
  }
}

const rt = makeRuntime()

describe('buildAgentContext (zh-CN)', () => {
  test('编剧视图:剧集标题 + 场景定位', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', sceneId: 'scene_001' }
    const ctx = buildAgentContext(rt, route, 'zh-CN')
    expect(ctx).toContain('「编剧」视图')
    expect(ctx).toContain('《暗河》')
    expect(ctx).toContain('内景. 旧货码头 - 夜')
  })

  test('编剧视图:分页模式标注', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', view: 'paged' }
    expect(buildAgentContext(rt, route, 'zh-CN')).toContain('分页模式')
  })

  test('编剧视图:无剧集时给兜底文案', () => {
    const route: AppRoute = { name: 'script' }
    expect(buildAgentContext(rt, route, 'zh-CN')).toContain('尚未选择剧集')
  })

  test('角色/布景视图:说明可维护的内容', () => {
    expect(buildAgentContext(rt, { name: 'characters' }, 'zh-CN')).toContain('「角色」视图')
    expect(buildAgentContext(rt, { name: 'sets' }, 'zh-CN')).toContain('「布景」视图')
  })

  test('世界观视图:说明正在维护可读取和修改的设定条目', () => {
    const route: AppRoute = { name: 'worldbuilding', dramaId: 'dreamloom' }
    const ctx = buildAgentContext(rt, route, 'zh-CN')
    expect(ctx).toContain('「世界观」视图')
    expect(ctx).toBe('用户正在「世界观」视图维护世界观设定(可读取、修改条目)')
  })

  test('非剧目视图:提供可读上下文', () => {
    expect(buildAgentContext(rt, { name: 'home' }, 'zh-CN')).toBe('用户正在首页')
    expect(buildAgentContext(rt, { name: 'dramas' }, 'zh-CN')).toBe('用户正在浏览剧目目录')
    expect(buildAgentContext(rt, { name: 'media' }, 'zh-CN')).toBe('用户正在浏览媒体集')
    expect(buildAgentContext(rt, { name: 'stageGlobal' }, 'zh-CN')).toBe('用户正在浏览全局 3D 场景库')
    expect(buildAgentContext(rt, { name: 'stageDrama' }, 'zh-CN')).toBe('用户正在浏览剧目 3D 场景')
    expect(buildAgentContext(rt, { name: 'stageEditor', sceneId: 'scene_001' }, 'zh-CN')).toBe('用户正在编辑 3D 场景')
  })

  test('无限画布视图:带当前画布名称和隔离 id', () => {
    const canvasId = `canvas-${'a'.repeat(64)}`
    const runtime = { ...rt, dramaId: canvasId, dramaName: '分镜草稿' }
    const ctx = buildAgentContext(runtime, { name: 'canvas', canvasId }, 'zh-CN')
    expect(ctx).toContain('无限画布')
    expect(ctx).toContain('分镜草稿')
    expect(ctx).toContain(`canvasId=${canvasId}`)
  })

  test('无限画布中的 3D 场景:带场景和画布 id', () => {
    const canvasId = `canvas-${'b'.repeat(64)}`
    const runtime = { ...rt, dramaId: canvasId, dramaName: '布景草图' }
    const ctx = buildAgentContext(runtime, { name: 'stageEditor', sceneId: 'scene_001', canvasOrigin: true, canvasId }, 'zh-CN')
    expect(ctx).toContain('sceneId=scene_001')
    expect(ctx).toContain(`canvasId=${canvasId}`)
  })

  test('分镜视图:剧集 + 表格页签', () => {
    const route: AppRoute = { name: 'storyboard', episodeId: 'episode_001', tab: 'table' }
    const ctx = buildAgentContext(rt, route, 'zh-CN')
    expect(ctx).toContain('《暗河》')
    expect(ctx).toContain('表格分镜')
  })

  test('未知场景 id 时回退为场景号,不报错', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', sceneId: 'scene_nope' }
    expect(buildAgentContext(rt, route, 'zh-CN')).toContain('scene_nope')
  })

  test('互动影游:带上当前流程和节点,而不是误报尚未选择剧集', () => {
    const runtime = {
      ...rt,
      session: {
        getInteractiveProject: () => ({
          flows: [{
            id: 'warehouse',
            name: '旧仓库',
            nodes: [{ id: 'investigation', name: '调查', sceneId: 'scene_interactive' }],
          }],
        }),
      },
    } as unknown as AppRuntime
    const route: AppRoute = {
      name: 'script',
      nodeRef: { flowId: 'warehouse', nodeId: 'investigation' },
    }
    const ctx = buildAgentContext(runtime, route, 'zh-CN')
    expect(ctx).toContain('「旧仓库」')
    expect(ctx).toContain('「调查」')
    expect(ctx).toContain('flowId=warehouse')
    expect(ctx).toContain('nodeId=investigation')
    expect(ctx).toContain('sceneId=scene_interactive')
    expect(ctx).not.toContain('尚未选择剧集')
  })

  test('includes the current interactive flow when the canvas has no selected node', () => {
    const session = createInitialDramaSession({ dramaId: 'ferry', medium: 'interactive', title: '末班渡轮' })
    const runtime: AppRuntime = { ...rt, medium: 'interactive', session }
    const first = session.getInteractiveProject()!.flows[0]!
    const dock = session.addInteractiveFlow('码头')
    expect(buildAgentContext(runtime, { name: 'script' }, 'zh-CN')).toContain(`flowId=${first.id}`)
    const selectedFlow = buildAgentContext(runtime, { name: 'script', flowId: dock.id }, 'en')
    expect(selectedFlow).toContain(`flowId=${dock.id}`)
    expect(selectedFlow).toContain('码头')
    const outline = buildAgentContext(runtime, { name: 'outline', flowId: dock.id }, 'zh-CN')
    expect(outline).toContain('全剧大纲')
    expect(outline).not.toContain('flowId=')
  })
})

describe('buildAgentContext (en)', () => {
  test('script view: English view name, user content verbatim', () => {
    const route: AppRoute = { name: 'script', episodeId: 'episode_001', sceneId: 'scene_001' }
    const ctx = buildAgentContext(rt, route, 'en')
    expect(ctx).toContain('"Writing"')
    // 用户内容(剧集标题、场景头)原样嵌入,不翻译。
    expect(ctx).toContain('暗河')
    expect(ctx).toContain('内景. 旧货码头 - 夜')
    expect(ctx).not.toContain('用户正在')
    expect(ctx).not.toMatch(/[「」《》。，；：！？]/)
  })

  test('home route: exact fallback sentence', () => {
    expect(buildAgentContext(rt, { name: 'home' }, 'en')).toBe('User is on the home screen')
  })

  test('canvas route: names the canvas and its id', () => {
    const canvasId = `canvas-${'c'.repeat(64)}`
    const runtime = { ...rt, dramaId: canvasId, dramaName: 'Storyboard drafts' }
    const ctx = buildAgentContext(runtime, { name: 'canvas', canvasId }, 'en')
    expect(ctx).toContain('infinite canvas')
    expect(ctx).toContain('Storyboard drafts')
    expect(ctx).toContain(`canvasId=${canvasId}`)
  })

  test('storyboard view: episode title verbatim, English tab name', () => {
    const route: AppRoute = { name: 'storyboard', episodeId: 'episode_001', tab: 'table' }
    const ctx = buildAgentContext(rt, route, 'en')
    expect(ctx).toContain('"Storyboard"')
    expect(ctx).toContain('暗河')
    expect(ctx).toContain('table')
    expect(ctx).not.toContain('用户正在')
    expect(ctx).not.toContain('《')
  })
})
