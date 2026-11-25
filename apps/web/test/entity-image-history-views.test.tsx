import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { ReplaceEntityImageCommand } from '@dreamloom/script-core'
import { EntityCardById } from '../src/components/EntityMentionCard.js'
import { updateCharacterLook } from '../src/entities/character-look.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { CharactersView } from '../src/views/CharactersView.js'
import { SetsView } from '../src/views/SetsView.js'
import { PropsView } from '../src/views/PropsView.js'
import { createTestRuntime } from './helpers.js'

const cases = [
  { kind: 'character', id: 'character_001', slot: 'character_avatar', tabs: [] },
  { kind: 'character', id: 'character_001', slot: 'character_styling', tabs: ['服化道', '定妆照'] },
  { kind: 'character', id: 'character_001', slot: 'character_three_view', tabs: ['服化道', '三视图'] },
  { kind: 'set', id: 'set_001', slot: 'set_scout', tabs: ['multi-view-main-set_001'] },
  { kind: 'set', id: 'set_001', slot: 'set_top_view', tabs: ['top-view-derived-set_001'] },
  { kind: 'set', id: 'set_001', slot: 'set_multi_view', tabs: ['multi-view-derived-set_001'] },
  { kind: 'prop', id: 'prop_001', slot: 'prop', tabs: [] },
] as const

function historyRuntime() {
  const runtime = createTestRuntime()
  const character = runtime.entityStore.getCharacter('character_001')!
  runtime.entityStore.upsertCharacter(updateCharacterLook(
    updateCharacterLook({ ...character, avatarAssetId: 'character_avatar' }, { asset: { role: 'reference', assetId: 'character_styling' } }),
    { asset: { role: 'three_view', assetId: 'character_three_view' } },
  ))
  runtime.entityStore.upsertSet({
    ...runtime.entityStore.getSet('set_001')!, imageAssetId: 'set_scout', topViewAssetId: 'set_top_view', multiViewAssetId: 'set_multi_view',
  })
  runtime.entityStore.upsertProp({ ...runtime.entityStore.getProp('prop_001')!, imageAssetId: 'prop' })
  const selected = vi.fn<(command: ReplaceEntityImageCommand) => void>()
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), 'http://example.test')
    if (url.pathname.endsWith('/providers')) return Response.json({ providers: [], defaultProvider: null })
    if (!url.pathname.endsWith('/entity-image-history')) return Response.json({ jobs: [] })
    if (init?.method === 'PUT') {
      const command = JSON.parse(String(init.body)) as ReplaceEntityImageCommand
      selected(command)
      return Response.json(command)
    }
    const versions = cases.filter(c => c.kind === url.searchParams.get('kind')).flatMap(({ id, slot }) =>
      [slot, slot + '-old'].map(assetId => ({ entityId: id, slot, assetId })),
    )
    return Response.json({ versions })
  })
  runtime.imageGen = { baseUrl: '/api', dramaId: runtime.dramaId, fetchFn }
  return { runtime, selected, fetchFn }
}

const views = { character: CharactersView, set: SetsView, prop: PropsView }
test.each(cases)('$slot previews and restores only the currently displayed slot', async ({ kind, id, slot, tabs }) => {
  const { runtime, selected } = historyRuntime()
  const View = views[kind]
  render(<AppRuntimeContext.Provider value={runtime}><View /></AppRuntimeContext.Provider>)
  const card = within(screen.getByTestId('entity-card-' + id))
  for (const tab of tabs) fireEvent.click(card.queryByTestId(tab) ?? card.getByRole('tab', { name: tab }))
  fireEvent.click(await card.findByTestId('image-history-toggle'))
  expect(card.queryByRole('button', { name: '局部重绘' })).not.toBeInTheDocument()
  expect(card.queryByTestId('image-area')).not.toBeInTheDocument()
  fireEvent.click(card.getByTestId('image-history-version-' + slot + '-old'))
  expect(card.getByTestId('image-history-preview')).toHaveAttribute('src', '/api/assets/' + slot + '-old')
  expect(card.getByTestId('image-history-version-' + slot)).toHaveAttribute('aria-current', 'true')
  expect(selected).not.toHaveBeenCalled()
  fireEvent.load(card.getByTestId('image-history-preview'))
  fireEvent.click(card.getByTestId('image-history-apply'))
  await waitFor(() => expect(selected).toHaveBeenCalledExactlyOnceWith({ entityId: id, slot, assetId: slot + '-old' }))
})

test('the card used by mentions and the production canvas requests only its own history', async () => {
  const { runtime, fetchFn } = historyRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><EntityCardById characterId="character_001" /></AppRuntimeContext.Provider>)
  fireEvent.click(await screen.findByTestId('image-history-toggle'))
  expect(fetchFn.mock.calls.map(([url]) => String(url))).toContain(
    '/api/dramas/dreamloom/image-gen/entity-image-history?kind=character&entityId=character_001',
  )
  expect(screen.getByTestId('image-history-version-character_avatar-old')).toBeInTheDocument()
})
