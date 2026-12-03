import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import type { ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import { RollFlowNode } from '../src/production/nodes.js'
import {
  ProductionFlowContext,
  type ProductionFlowContextValue,
} from '../src/production/flow-context.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'

test('production shot description retains mixed mentions and deleted prop snapshots', async () => {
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
    <AppRuntimeContext.Provider value={runtime}>
      <ReactFlowProvider>
        <ProductionFlowContext.Provider value={context}>
          <RollFlowNode />
        </ProductionFlowContext.Provider>
      </ReactFlowProvider>
    </AppRuntimeContext.Provider>,
  )
  const editor = await within(screen.getByTestId(`flow-shot-${shot.id}`)).findByRole('textbox')
  expect(editor.querySelector('[data-mention-prop-id="prop_gone"]')).toHaveTextContent('旧怀表')
  expect(editor.querySelector('[data-mention-character-id="character_001"]')).toHaveTextContent('林萧')
  expect(screen.queryByTestId(`flow-shot-gen-${shot.id}`)).not.toBeInTheDocument()
})
