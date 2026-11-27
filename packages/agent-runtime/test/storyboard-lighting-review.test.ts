import { MockLanguageModelV3 } from 'ai/test'
import { expect, test, vi } from 'vitest'
import { withStoryboardLightingReview } from '../src/agent/storyboard-lighting-review.js'
import type { AgentLlmProvider } from '../src/agent/llm/types.js'
import type { ScriptToolExecutor } from '../src/agent/tools/script.js'

test('a lighting conflict leaves the scene untouched until the corrected batch passes', async () => {
  const sceneId = 'scene_1'
  const episodeId = 'episode_1'
  const execute = vi.fn<ScriptToolExecutor>(async (name) => {
    if (name === 'read_script') return { episodes: [{ episodeId, scenes: [{ sceneId, heading: '暗舱', blocks: [] }] }] }
    if (name === 'get_shots_by_scene') return { shots: [{ description: '过道朝向舱门。' }] }
    return { shotIds: ['shot_2'] }
  })
  let verdict = '镜 1 从背后拍，脸在画外。'
  const provider: AgentLlmProvider = {
    id: 'mock', capabilities: { models: ['mock'], toolCalling: true },
    model: () => new MockLanguageModelV3({
      doGenerate: async ({ prompt }) => {
        expect(JSON.stringify(prompt)).toContain('过道朝向舱门。')
        return {
          content: [{ type: 'text', text: verdict }],
          finishReason: { unified: 'stop', raw: 'stop' }, warnings: [],
          usage: {
            inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 1, text: undefined, reasoning: undefined },
          },
        }
      },
    }),
  }
  const review = withStoryboardLightingReview(execute, provider, {
    dramaId: 'drama_1', userId: 'user_1', sessionId: 'session_1',
  }, new AbortController().signal)
  const batch = { episodeId, sceneId, shots: [{ description: '从背后看见脸上的高光。' }] }
  const write = 'create_storyboard_shots'
  expect(await review(write, batch)).toMatchObject({ status: 'revision_required', saved: false })
  expect(execute.mock.calls.filter(([name]) => name === write)).toHaveLength(0)
  verdict = 'PASS'
  const corrected = { ...batch, shots: [{ description: '从背后只看见肩线。' }] }
  expect(await review(write, corrected)).toEqual({ shotIds: ['shot_2'] })
  expect(execute.mock.calls.filter(([name]) => name === write)).toEqual([[write, corrected]])
})
