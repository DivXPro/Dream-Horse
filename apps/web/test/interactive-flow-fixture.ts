import {
  appendBlocks,
  createInitialDramaSession,
  createMemoryEntityStore,
  INTERACTIVE_SCRIPT_ID,
} from '@dreamloom/script-core'
import type { SceneId, SetId } from '@dreamloom/script-core'
import type { AppRuntime } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'

function setSceneSet(
  runtime: AppRuntime,
  sceneId: SceneId,
  setId: SetId,
  headingText: string,
) {
  const heading = runtime.session
    .getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)
    .find((block) => block.type === 'sceneHeading' && block.sceneId === sceneId)
  if (heading?.type !== 'sceneHeading') throw new Error('scene heading not found')
  runtime.session.replaceSceneHeading({ ...heading, setId, text: headingText })
}

/** Two story flows with one scene each, different sets, and different speakers. */
export function createInteractiveFlowRuntime(): AppRuntime {
  const base = createTestRuntime()
  const session = createInitialDramaSession({
    dramaId: 'interactive',
    medium: 'interactive',
    title: 'Ferry',
  })
  const entityStore = createMemoryEntityStore({
    sets: {
      set_dock: { id: 'set_dock', name: 'Dock', createdAt: 0 },
      set_pavilion: { id: 'set_pavilion', name: 'Pavilion', createdAt: 0 },
    },
    characters: {
      character_alice: { id: 'character_alice', name: 'Alice', color: '#111111', createdAt: 0 },
      character_bob: { id: 'character_bob', name: 'Bob', color: '#222222', createdAt: 0 },
    },
  })
  const project = session.getInteractiveProject()
  const ferry = project?.flows[0]
  if (!project || !ferry) throw new Error('interactive flow not found')
  const pavilion = session.addInteractiveFlow('Pavilion route')
  const dockNode = session.addInteractiveNode(ferry.id, { name: 'Dock', x: 0, y: 0 })
  const pavilionNode = session.addInteractiveNode(pavilion.id, { name: 'Pavilion', x: 0, y: 0 })
  const runtime: AppRuntime = {
    ...base,
    dramaId: 'interactive',
    dramaName: 'Ferry',
    medium: 'interactive',
    session,
    entityStore,
  }

  setSceneSet(runtime, dockNode.sceneId, 'set_dock' as SetId, 'INT. Dock')
  setSceneSet(runtime, pavilionNode.sceneId, 'set_pavilion' as SetId, 'INT. Pavilion')
  appendBlocks(session, entityStore, {
    sceneId: dockNode.sceneId,
    blocks: [{ type: 'characterCue', character: 'Alice' }, { type: 'dialogue', text: 'Welcome.' }],
  })
  appendBlocks(session, entityStore, {
    sceneId: pavilionNode.sceneId,
    blocks: [{ type: 'characterCue', character: 'Bob' }, { type: 'dialogue', text: 'Come in.' }],
  })

  return runtime
}
