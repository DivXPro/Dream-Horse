import { expect, test, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'
import {
  DEFAULT_FORMAT_CONFIG,
  createDramaSession,
  createMemoryEntityStore,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { DramaSession, SceneId } from '@dreamloom/script-core'
import { ScriptEditor } from '../components/ScriptEditor.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * The history preview's exact mounting: `lease={null}` makes the editor
 * read-only, but ProseMirror's flag alone never reaches the structured node
 * views — they must consult `editor.isEditable` before opening a picker,
 * opening the scene-number menu, or writing.
 */
function mountReadOnlyPreview() {
  const session = createDramaSession(seedFeatureFilm())
  session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: true })
  const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
  const upsertLocation = vi.spyOn(dictionary, 'upsertLocation')
  const upsertCharacter = vi.spyOn(dictionary, 'upsertCharacter')
  const view = render(
    <ScriptEditor
      session={session}
      episodeId="episode_001"
      format="hollywood"
      lease={null}
      entityDictionary={dictionary}
    />,
  )
  return { session, upsertLocation, upsertCharacter, ...view }
}

/** Stored block text of the episode — a write changes exactly this. */
function episodeText(session: DramaSession): string[] {
  return session.getEpisodeBlocks('episode_001').map((block) => block.text)
}

/** Any structured picker or menu popup (they all portal to <body>). */
const openPopup = () => document.body.querySelector('.dl-option-popup')

test('a read-only editor never opens a scene-heading field', async () => {
  const { session, upsertLocation, container } = mountReadOnlyPreview()
  const before = episodeText(session)
  const segment = await waitFor(() => {
    const element = container.querySelector<HTMLElement>(
      '.dl-scene-heading .dl-heading-segment',
    )
    if (!element) throw new Error('scene heading not rendered yet')
    return element
  })

  fireEvent.click(segment)
  await nextTick()

  // The segment stays a plain label: no picker mounts, nothing is written.
  expect(openPopup()).toBeNull()
  expect(episodeText(session)).toEqual(before)
  expect(upsertLocation).not.toHaveBeenCalled()
})

test('a read-only editor keeps the scene number non-interactive', async () => {
  const { session, container } = mountReadOnlyPreview()
  const number = await waitFor(() => {
    const element = container.querySelector<HTMLElement>('.dl-scene-no')
    if (!element) throw new Error('scene number not rendered yet')
    return element
  })
  expect(number.getAttribute('role')).toBeNull()

  fireEvent.click(number)
  await nextTick()

  expect(document.body.querySelector('.dl-scene-no-popup')).toBeNull()
  expect(session.getScene('scene_001' as SceneId)?.status).toBe('draft')
})

test('a read-only editor never opens the character-cue picker', async () => {
  const { session, upsertCharacter, container } = mountReadOnlyPreview()
  const before = episodeText(session)
  const segment = await waitFor(() => {
    const element = container.querySelector<HTMLElement>(
      '.dl-character-cue .dl-heading-segment',
    )
    if (!element) throw new Error('character cue not rendered yet')
    return element
  })

  fireEvent.click(segment)
  await nextTick()

  expect(openPopup()).toBeNull()
  expect(episodeText(session)).toEqual(before)
  expect(upsertCharacter).not.toHaveBeenCalled()
})
