import { expect, test } from 'vitest'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import { diffVersionSessions } from './version-diff.js'

function versions() {
  const before = createDramaSession({ ...seedFeatureFilm(), dramaId: 'd1' })
  const after = createDramaSession({ ...seedFeatureFilm(), dramaId: 'd1' })
  const episodeId = before.getEpisodeIds()[0]!
  const block = before.getEpisodeBlocks(episodeId)[1]!
  return { before, after, episodeId, blockId: block.blockId, text: block.text }
}

test('diffs a block whose text changed between two versions', () => {
  const { before, after, episodeId, blockId, text } = versions()
  after.setBlockText(blockId, `${text}她停下了脚步。`)

  expect(diffVersionSessions(before, after, episodeId)).toEqual([
    {
      blockId,
      kind: 'update',
      beforeText: text,
      afterText: `${text}她停下了脚步。`,
    },
  ])
})

test('returns no changes for identical versions', () => {
  const { before, after, episodeId } = versions()
  expect(diffVersionSessions(before, after, episodeId)).toEqual([])
})
