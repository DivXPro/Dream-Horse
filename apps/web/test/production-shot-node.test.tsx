import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import type { ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import { ShotFlowNode } from '../src/production/nodes.js'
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
    location: null,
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
    imageGen: {
      stateForRef: () => ({
        activeJob: null,
        assetId: null,
        succeededJobId: null,
        failedJob: null,
      }),
      createJob: vi.fn(),
    },
  }

  render(
    <ReactFlowProvider>
      <ProductionFlowContext.Provider value={context}>
        <ShotFlowNode data={{ shot, index: 1 }} />
      </ProductionFlowContext.Provider>
    </ReactFlowProvider>,
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  fireEvent.click(screen.getByTestId('flow-shot-gen-pshot_test'))
  const prompt = screen.getByLabelText('生图提示词')
  expect(prompt).toHaveValue('拿着旧怀表转身林萧')
  expect(prompt).not.toHaveValue(expect.stringContaining('prop_gone'))
  expect(prompt).not.toHaveValue(expect.stringContaining('character_001'))
})
