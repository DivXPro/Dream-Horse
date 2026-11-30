import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import type { ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import { RollFlowNode } from '../src/production/nodes.js'
import {
  ProductionFlowContext,
  type ProductionFlowContextValue,
} from '../src/production/flow-context.js'
import { createTestRuntime } from './helpers.js'

test('production image default prompt resolves mixed mentions and deleted prop snapshots', async () => {
  const runtime = createTestRuntime()
  const scene = runtime.session.getEpisodeProjection(runtime.entityStore, 'episode_001' as never)
    .scenes[0]!
  const roll: ProductionRoll = {
    id: 'roll_test' as never,
    episodeId: scene.episodeId,
    sceneId: scene.sceneId,
    order: 0,
    createdAt: 0,
  }
  const shot: ProductionShot = {
    id: 'pshot_test' as never,
    episodeId: scene.episodeId,
    sceneId: scene.sceneId,
    rollId: roll.id,
    order: 0,
    text: '拿着转身',
    mentions: [
      { propId: 'prop_gone' as never, name: '旧怀表', index: 2 },
      { characterId: 'character_001' as never, index: 4 },
    ],
    createdAt: 0,
  }
  const context: ProductionFlowContextValue = {
    session: runtime.session,
    entityStore: runtime.entityStore,
    assetStore: runtime.assetStore,
    settings: runtime.session.getProductionSettings(),
    scene,
    set: null,
    characters: [runtime.entityStore.getCharacter('character_001' as never)!],
    allRolls: [{ roll, index: 1 }],
    currentRoll: {
      roll,
      index: 1,
      shots: [shot],
      video: { activeJob: null, failedJob: null, versions: [], latestLastFrameAssetId: null },
      prevLastFrameAssetId: null,
      isFirstRoll: true,
    },
    scriptShots: [],
    production: runtime.session.getSceneProduction(scene.sceneId),
    removeNode: vi.fn(),
    addNode: vi.fn(),
    references: {
      sets: [],
      characters: [runtime.entityStore.getCharacter('character_001' as never)!],
      props: [],
    },
    imageGen: {
      stateForRef: () => ({
        activeJob: null,
        assetId: null,
        succeededJobId: null,
        failedJob: null,
      }),
      createJob: vi.fn(),
      providers: [{
        id: 'legacy',
        capabilities: {
          modes: ['text_to_image', 'image_to_image'],
          sizeHandling: 'arbitrary',
          maxReferences: 4,
          supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
          execution: 'sync',
        },
      }],
      defaultProvider: 'legacy',
    },
  }

  render(
    <ReactFlowProvider>
      <ProductionFlowContext.Provider value={context}>
        {/* 分镜卡收在胶片节点内,经 RollFlowNode 渲染。 */}
        <RollFlowNode />
      </ProductionFlowContext.Provider>
    </ReactFlowProvider>,
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  fireEvent.click(screen.getByTestId('flow-shot-gen-pshot_test'))
  // 直出模式:提示词在任务请求里,mention 回填展示名,失效快照跳过。
  await waitFor(() => expect(context.imageGen.createJob).toHaveBeenCalled())
  const request = vi.mocked(context.imageGen.createJob).mock.calls[0]![0] as {
    prompt: string
  }
  expect(request.prompt).toBe('拿着旧怀表转身林萧')
  expect(request.prompt).not.toContain('prop_gone')
  expect(request.prompt).not.toContain('character_001')
})
