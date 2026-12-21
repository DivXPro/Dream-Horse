import { expect, test } from '@playwright/test'
import {
  createDramaSession,
  createHttpDramaStore,
  restoreDrama,
  seedFeatureFilm,
  seedFeatureFilmEntities,
  snapshotRowFromSession,
} from '@dreamloom/script-core'
import type { EpisodeId, Shot } from '@dreamloom/script-core'

const episodeId = 'episode_001' as EpisodeId
const originalShot: Shot = {
  id: 'shot_continuous_writing',
  episodeId,
  sceneId: 'scene_001',
  order: 0,
  description: '临时测试分镜',
  createdAt: 0,
}

for (const format of ['hollywood', 'asian'] as const) {
  test(`${format}: keyboard writing, heading edit and undo survive reopening`, async ({ page, request, baseURL }) => {
    const created = await request.post('/api/dramas', {
      data: { name: `临时连续写作 ${format}`, medium: 'film', primaryLanguage: 'zh-CN' },
    })
    expect(created.ok()).toBe(true)
    const { id: dramaId } = await created.json() as { id: string }
    const api = `${baseURL}/api`
    const store = createHttpDramaStore(api, dramaId)
    const fixture = seedFeatureFilm()
    const episode = fixture.episodes[episodeId]!
    const heading = episode.blocks[0]!
    if (heading.type !== 'sceneHeading') throw new Error('Expected a fixture heading')
    const originalSet = `set_${dramaId}_original`
    const newSet = `set_${dramaId}_new`
    const firstCharacter = `character_${dramaId}_first`
    const secondCharacter = `character_${dramaId}_second`
    const session = createDramaSession({
      dramaId,
      episodes: {
        [episodeId]: {
          ...episode,
          blocks: [{ ...heading, setId: originalSet }, { type: 'action', blockId: 'block_blank', text: '' }],
        },
      },
    })
    session.upsertShot(originalShot)
    await store.writeSnapshot(snapshotRowFromSession(session))

    const entities = seedFeatureFilmEntities()
    const prefix = `/api/dramas/${dramaId}`
    for (const [kind, entries] of [
      ['sets', Object.values(entities.sets).map((entry) => ({
        ...entry, id: entry.id === 'set_001' ? originalSet : newSet,
      }))],
      ['characters', Object.values(entities.characters).map((entry) =>
        entry.id === 'character_001'
          ? { ...entry, id: firstCharacter, name: '林岚' }
          : { ...entry, id: secondCharacter })],
    ] as const) {
      for (const entry of entries) {
        const response = await request.put(`${prefix}/${kind}/${entry.id}`, { data: entry })
        expect(response.ok()).toBe(true)
      }
    }

    const path = `/#/dramas/${dramaId}/episodes/${episodeId}`
    const persisted = () => restoreDrama(store, dramaId)
    const savedBlocks = async () => (await persisted()).exportSnapshot().episodes[episodeId]!.blocks
    await page.goto(path)
    const editor = page.locator('.tiptap[contenteditable="true"]')
    const headings = editor.locator('.dl-scene-heading')
    const popup = page.locator('.dl-option-popup').first()
    const search = popup.locator('.dl-entity-combobox-input')
    const { keyboard } = page
    await expect(headings).toHaveCount(1)
    if (format === 'asian') {
      const asianTab = page.getByRole('tab', { name: /^(Asian|亚洲)/ })
      if (!(await asianTab.isVisible())) await page.getByRole('button', { name: /^(Info|信息)$/ }).press('Enter')
      await asianTab.press('Enter')
      await expect(asianTab).toHaveAttribute('aria-selected', 'true')
      await expect(headings.first().locator('.dl-heading-segment')).toHaveText(['旧货码头', '夜', '内'])
    }
    await editor.focus()
    await keyboard.press('ArrowDown')
    await keyboard.press('Tab')
    await expect(search).toBeFocused()
    await keyboard.press('Tab')
    await keyboard.press('Tab')
    await expect(popup.getByRole('option').first()).toBeFocused()
    await keyboard.press('Tab')
    await expect(headings).toHaveCount(2)

    const selection = () => editor.evaluate((element) => {
      const { state } = (element as HTMLElement & { editor: import('@tiptap/core').Editor }).editor
      const { $from } = state.selection
      return [$from.parent.type.name, $from.index(0)]
    })
    expect(await selection()).toEqual(['sceneHeading', 1])
    const selectSecondWithTab = async () => {
      await expect(popup.getByRole('option').first()).toBeFocused()
      await keyboard.press('ArrowDown')
      await expect(popup.getByRole('option').nth(1)).toBeFocused()
      await keyboard.press('Tab')
    }
    if (format === 'hollywood') await selectSecondWithTab()
    await expect(search).toBeFocused()
    await keyboard.insertText('茶馆后门')
    await keyboard.press('Tab')
    expect(await selection()).toEqual(['sceneHeading', 1])
    await selectSecondWithTab()
    if (format === 'asian') await selectSecondWithTab()
    await expect(popup).toHaveCount(0)
    expect(await selection()).toEqual(['action', 2])

    const actionLines = ['风吹动门帘。', '老周放下茶杯。']
    await keyboard.insertText(actionLines[0]!)
    await keyboard.press('Enter')
    await keyboard.insertText(actionLines[1]!)
    await keyboard.press('Enter')
    await keyboard.press('Tab')

    const dialogueLines = ['你来早了。', '刚到。', '带钥匙了吗？', '在这里。', '走吧。', '好。']
    for (const [index, line] of dialogueLines.entries()) {
      await expect(search).toBeFocused()
      await keyboard.insertText(index % 2 === 0 ? '林' : '老周')
      await keyboard.press('Enter')
      if (index === 0) {
        await keyboard.press('Tab')
        await keyboard.insertText('压低声音')
        await keyboard.press('Enter')
      }
      await keyboard.insertText(line)
      if (index < dialogueLines.length - 1) await keyboard.press('Enter')
    }

    const blocks = editor.locator('[data-block-type]')
    await expect(blocks).toHaveCount(17)
    await expect(editor.locator('[data-block-type="action"]')).toHaveText(actionLines)
    await expect(editor.locator('[data-block-type="dialogue"]')).toHaveText(dialogueLines)
    await expect(editor.locator('[data-block-type="parenthetical"]')).toHaveText('压低声音')
    await expect.poll(async () => (await savedBlocks()).length).toBe(17)
    const written = await savedBlocks()
    expect(written[1]).toMatchObject({
      type: 'sceneHeading', sceneId: expect.stringMatching(/^scene_/),
      intExt: 'EXT', setId: newSet, timeOfDay: '夜',
    })
    expect(written.filter((block) => block.type === 'characterCue').map((block) => block.characterId))
      .toEqual(Array.from({ length: 6 }, (_, index) => index % 2 === 0 ? firstCharacter : secondCharacter))

    const setSegment = headings.first().locator('.dl-heading-segment').getByText('旧货码头', { exact: true })
    await setSegment.click()
    await expect(search).toBeFocused()
    await keyboard.insertText('取消地点')
    await keyboard.press('Escape')
    await expect(setSegment).toBeVisible()
    await setSegment.click()
    await expect(search).toBeFocused()
    await keyboard.insertText('茶馆后门')
    await keyboard.press('Tab')
    await expect.poll(async () => (await savedBlocks())[0]).toMatchObject({
      type: 'sceneHeading', sceneId: originalShot.sceneId, setId: newSet,
    })
    await expect(blocks).toHaveCount(17)
    await keyboard.press('ControlOrMeta+z')
    await expect(setSegment).toBeVisible()
    await expect.poll(savedBlocks).toEqual(written)

    await page.reload()
    await expect(blocks).toHaveCount(17)
    await expect(headings).toHaveCount(2)
    await expect(headings.nth(1).locator('.dl-heading-segment')).toHaveText(
      format === 'hollywood' ? ['外', '茶馆后门', '夜'] : ['茶馆后门', '夜', '外'],
    )
    await expect(setSegment).toBeVisible()
    await expect(editor.locator('[data-block-type="dialogue"]')).toHaveText(dialogueLines)
    const restored = await persisted()
    expect(restored.exportSnapshot().episodes[episodeId]!.blocks).toEqual(written)
    expect(restored.getShotsByScene(originalShot.sceneId)).toEqual([originalShot])
    for (const kind of ['sets', 'characters'] as const) {
      const response = await request.get(`${prefix}/${kind}`)
      expect(response.ok()).toBe(true)
      expect((await response.json())[kind]).toHaveLength(2)
    }
  })
}
