import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createDramaSession, createHttpDramaStore, seedFeatureFilm, snapshotRowFromSession } from '@dreamloom/script-core'

test('分镜高级生成使用角色形象与造型合成参考图', async ({ page, request, baseURL }) => {
  test.setTimeout(90_000)
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  const created = await request.post('/api/dramas', { data: { name: '角色合成参考图验收', medium: 'film', primaryLanguage: 'en' } })
  expect(created.ok()).toBe(true)
  const { id: dramaId } = await created.json() as { id: string }
  try {
    const upload = async (name: string) => {
      const buffer = await readFile(new URL(`../public/production/styles/${name}.webp`, import.meta.url))
      const response = await request.post(`/api/dramas/${dramaId}/assets?type=production_image`, {
        multipart: { file: { name: `${name}.webp`, mimeType: 'image/webp', buffer } },
      })
      expect(response.ok()).toBe(true)
      return (await response.json() as { assetId: string }).assetId
    }
    const [avatar, threeView, legacy, secondAvatar, secondCostume] = await Promise.all(
      ['symmetry', 'retro', 'realist', 'noir', 'fresh'].map(upload),
    )
    const character = (id: string, name: string, avatarAssetId: string, assets: { assetId: string; role: 'three_view' | 'reference'; sortOrder: number }[]) => ({
      id, name, color: '#123456', avatarAssetId, createdAt: 1,
      look: { id: `look_${id}`, name: '默认造型', isDefault: true, assets },
    })
    for (const value of [
      character('character_e2e_a', '合成甲', avatar, [{ assetId: legacy, role: 'reference', sortOrder: 0 }, { assetId: threeView, role: 'three_view', sortOrder: 1 }]),
      character('character_e2e_b', '合成乙', secondAvatar, [{ assetId: secondCostume, role: 'reference', sortOrder: 0 }]),
      { id: 'character_e2e_c', name: '仅有形象', color: '#123456', avatarAssetId: avatar, createdAt: 1 },
    ]) {
      const response = await request.put(`/api/dramas/${dramaId}/characters/${value.id}`, { data: value })
      expect(response.ok()).toBe(true)
    }
    const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
    session.upsertShot({ id: 'shot_look_e2e', episodeId: 'episode_001', sceneId: 'scene_001', order: 0, description: '走向码头', mentions: [{ characterId: 'character_e2e_a', index: 0 }], createdAt: 1 })
    await createHttpDramaStore(new URL('/api', baseURL).href, dramaId).writeSnapshot(snapshotRowFromSession(session))

    const url = `/api/dramas/${dramaId}/image-gen/character-look-references`
    const createReferences = async () => {
      const response = await request.post(url, { data: { characterIds: ['character_e2e_a', 'character_e2e_b', 'character_e2e_c'] } })
      expect(response.ok()).toBe(true)
      return (await response.json() as { references: { characterId: string; assetId: string; avatarAssetId: string; costumeAssetId: string }[] }).references
    }
    const references = await createReferences()
    expect(references).toHaveLength(2)
    expect(references.find((item) => item.characterId === 'character_e2e_a')).toMatchObject({ avatarAssetId: avatar, costumeAssetId: threeView })
    expect(references.find((item) => item.characterId === 'character_e2e_b')).toMatchObject({ avatarAssetId: secondAvatar, costumeAssetId: secondCostume })
    expect(await createReferences()).toEqual(references)
    for (const reference of references) {
      const image = await request.get(`/api/dramas/${dramaId}/assets/${reference.assetId}`)
      expect(image.ok()).toBe(true)
      expect(image.headers()['content-type']).toMatch(/^image\//)
      expect((await image.body()).length).toBeGreaterThan(0)
    }

    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.goto(`/#/dramas/${dramaId}/storyboard/episode_001/canvas/scene_001`)
    const card = page.getByTestId('canvas-card-shot_look_e2e')
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: '选择模型' }).click()
    await page.getByRole('menuitem', { name: '高级生成' }).click()
    const dialog = page.getByRole('dialog', { name: '高级生成' })
    const selected = dialog.getByRole('group', { name: '参考图' })
    await expect(selected.getByRole('img', { name: '角色「合成甲」形象与造型参考' }), await dialog.innerText()).toBeVisible()
    await expect(selected.locator('img')).toHaveCount(1)
    const expected = references.find((item) => item.characterId === 'character_e2e_a')!
    await expect(selected.locator('img')).toHaveAttribute('src', new RegExp(`${expected.assetId}$`))
    await dialog.locator('button[aria-label="添加参考图"][aria-haspopup="menu"]').click()
    await page.getByRole('menuitem', { name: '选择资源' }).click()
    const picker = page.getByRole('dialog', { name: '添加参考图' })
    await picker.getByRole('button', { name: '角色形象', exact: true }).click()
    await picker.getByRole('button', { name: '合成甲', exact: true }).click()
    await expect(picker.getByRole('button', { name: '合成甲', exact: true })).toHaveAttribute('aria-description', '正面照')
    await picker.getByRole('button', { name: '默认造型', exact: true }).click()
    const threeViewButton = picker.getByRole('button', { name: '合成甲', exact: true }).filter({ has: page.locator(`img[src$="${threeView}"]`) })
    await expect(threeViewButton).toHaveAttribute('aria-description', '定妆照')
    await picker.getByLabel('当前位置').getByRole('button', { name: '角色形象', exact: true }).click()
    await picker.getByRole('button', { name: '合成乙', exact: true }).click()
    await expect(picker.getByRole('button', { name: '角色「合成乙」形象与造型参考', exact: true })).toBeVisible()
    await picker.getByRole('button', { name: '角色「合成乙」形象与造型参考', exact: true }).click()
    await picker.getByRole('button', { name: /添加 2 张/ }).click()
    await expect(selected.locator('img')).toHaveCount(2)
    const secondReference = references.find((item) => item.characterId === 'character_e2e_b')!
    await expect(selected.locator('img').nth(1)).toHaveAttribute('src', new RegExp(`${secondReference.assetId}$`))
    const submitted = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/image-gen/jobs'))
    await dialog.getByRole('button', { name: '生成', exact: true }).click()
    const response = await submitted
    expect(response.ok()).toBe(true)
    const body = response.request().postDataJSON() as { referenceAssetIds: string[]; brief: { references: string[] } }
    expect(body.referenceAssetIds).toEqual([expected.assetId, secondReference.assetId])
    expect(body.brief.references).toEqual([
      'Portrait and styling reference for "合成甲". All views show the same character.',
      'Portrait and styling reference for "合成乙". All views show the same character.',
    ])
    expect(pageErrors).toEqual([])
  } finally {
    try {
      await page.goto('about:blank')
    } finally {
      await request.delete(`/api/dramas/${dramaId}`)
    }
  }
})
