import { expect, test } from 'vitest'
import { createDramaSession, createMemoryEntityDictionary, seedFeatureFilm, seedFeatureFilmEntities } from '@dreamloom/script-core'
import type { DramaSnapshot, ScriptNode } from '@dreamloom/script-core'

type SceneHeadingNode = Extract<ScriptNode, { type: 'sceneHeading' }>
type ActionNode = Extract<ScriptNode, { type: 'action' }>
type CharacterCueNode = Extract<ScriptNode, { type: 'characterCue' }>
import { buildRewriteContext } from './script-rewrite-context.js'

function fixture() {
  return {
    session: createDramaSession(seedFeatureFilm()),
    dictionary: createMemoryEntityDictionary(seedFeatureFilmEntities()),
    episodeId: 'episode_001' as const,
  }
}

test('reads the surrounding scene and its characters from the episode', () => {
  const { session, dictionary, episodeId } = fixture()

  expect(
    buildRewriteContext({ session, dictionary, episodeId, blockId: 'block_004' }),
  ).toEqual({
    episodeTitle: '暗河',
    sceneHeading: '内景. 旧货码头 - 夜',
    prevBlocks: ['雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。', '林萧'],
    nextBlocks: [],
    characters: [{ name: '林萧' }],
  })
})

test('stops the surrounding blocks at the scene boundaries', () => {
  const { session, dictionary, episodeId } = fixture()

  // block_010 is the last dialogue of scene_003; its scene starts at block_007,
  // so scene_001's action line (block_006) must not leak in.
  expect(
    buildRewriteContext({ session, dictionary, episodeId, blockId: 'block_010' }),
  ).toMatchObject({
    sceneHeading: '内景. 旧货码头 - 黄昏',
    prevBlocks: ['林萧', '低声'],
    nextBlocks: [],
  })
})

test('keeps at most three blocks on each side', () => {
  const heading: SceneHeadingNode = {
    type: 'sceneHeading',
    blockId: 'b1',
    sceneId: 's1',
    intExt: 'INT',
    locationId: 'location_001',
    timeOfDay: '夜',
    status: 'draft',
    text: '内景. 旧货码头 - 夜',
  }
  const line = (n: number): ActionNode => ({
    type: 'action',
    blockId: `a${n}`,
    text: `动作${n}`,
  })
  const cue: CharacterCueNode = {
    type: 'characterCue',
    blockId: 'c1',
    characterId: 'character_001',
    text: '林萧',
  }
  const snapshot: DramaSnapshot = {
    dramaId: 'd1',
    episodes: {
      ep1: {
        episodeId: 'ep1',
        title: '第一集',
        blocks: [heading, line(1), line(2), line(3), line(4), cue, line(5), line(6), line(7), line(8)],
      },
    },
  }
  const session = createDramaSession(snapshot)
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())

  expect(
    buildRewriteContext({ session, dictionary, episodeId: 'ep1' as never, blockId: 'c1' }),
  ).toEqual({
    episodeTitle: '第一集',
    sceneHeading: '内景. 旧货码头 - 夜',
    prevBlocks: ['动作2', '动作3', '动作4'],
    nextBlocks: ['动作5', '动作6', '动作7'],
    characters: [{ name: '林萧' }],
  })
})

test('skips empty neighbours and starts before the first scene heading', () => {
  const snapshot: DramaSnapshot = {
    dramaId: 'd1',
    episodes: {
      ep1: {
        episodeId: 'ep1',
        title: '',
        blocks: [
          { type: 'action', blockId: 'p1', text: '开场动作' },
          { type: 'action', blockId: 'p2', text: '' },
          { type: 'action', blockId: 'p3', text: '接着' },
        ],
      },
    },
  }
  const session = createDramaSession(snapshot)
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())

  // A cold open has no heading: the scene runs from the document start, and an
  // empty block is no context at all.
  expect(
    buildRewriteContext({ session, dictionary, episodeId: 'ep1' as never, blockId: 'p3' }),
  ).toEqual({
    episodeTitle: '',
    sceneHeading: '',
    prevBlocks: ['开场动作'],
    nextBlocks: [],
    characters: [],
  })
})

test('describes scene characters from the entity dictionary', () => {
  const { session, dictionary, episodeId } = fixture()
  dictionary.upsertCharacter({
    id: 'character_001',
    name: '林萧',
    color: 'amber',
    bio: '沉默的钟表匠',
    createdAt: 0,
  })

  expect(
    buildRewriteContext({ session, dictionary, episodeId, blockId: 'block_004' }),
  ).toMatchObject({ characters: [{ name: '林萧', description: '沉默的钟表匠' }] })
})

test('falls back to an empty context for a block the episode does not hold', () => {
  const { session, dictionary, episodeId } = fixture()

  expect(
    buildRewriteContext({ session, dictionary, episodeId, blockId: 'block_missing' }),
  ).toEqual({
    episodeTitle: '暗河',
    sceneHeading: '',
    prevBlocks: [],
    nextBlocks: [],
    characters: [],
  })
})
