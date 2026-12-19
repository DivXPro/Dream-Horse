import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function launchEnv(env: Record<string, string | undefined>) {
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) values[key] = value
  }
  return values
}

async function clickNativeMenu(app: ElectronApplication, id: string) {
  await app.evaluate(({ BrowserWindow, Menu }, menuId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(menuId)
    if (!item) throw new Error(`Missing native menu item ${menuId}`)
    item.click(item, BrowserWindow.getAllWindows()[0], {} as Electron.KeyboardEvent)
  }, id)
}

function studioButton(page: Page, name: string) {
  return page.getByTestId('stage-editor').getByRole('button', { name, exact: true })
}

async function addCommand(page: Page, menu: string, kind: 'model' | 'camera' | 'anchor', label: string) {
  await studioButton(page, menu).click()
  const command = page.locator(`[data-command="add.${kind}"]`)
  await expect(command).toContainText(label)
  return command
}

async function verifyCameraMenu(page: Page) {
  const camera = await addCommand(page, '添加', 'camera', '添加相机')
  await expect(camera).toBeVisible()
  await expect(camera).not.toContainText('Add camera')
  await page.keyboard.press('Escape')
  await expect(camera).toBeHidden()
}

test('macOS application menu omits File and Camera Studio', async () => {
  test.skip(process.platform !== 'darwin')
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-menu-e2e-'))
  const env: Record<string, string | undefined> = { ...process.env, DREAMLOOM_USER_DATA_DIR: workDir }
  delete env.DREAMLOOM_WEB_DEV_URL
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${join(workDir, 'profile')}`],
    env: launchEnv(env),
  }).catch(async (error) => {
    await rm(workDir, { recursive: true, force: true })
    throw error
  })
  try {
    await app.firstWindow()
    const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map(({ role, id, submenu }) => ({
      role: role?.toLowerCase(), id, commands: submenu?.items.map(item => item.role),
    })))
    expect(menu?.some(({ role }) => role === 'filemenu')).toBe(false)
    expect(menu?.some(({ id }) => id === 'camera-studio')).toBe(false)
    expect(menu?.find(({ role }) => role === 'editmenu')?.commands).toEqual(expect.arrayContaining(['undo', 'redo']))
  } finally {
    await app.close()
    await rm(workDir, { recursive: true, force: true })
  }
})

test('Camera Studio desktop restores snapshots, exports to the media library and retries a failed close', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-camera-e2e-'))
  const env = { ...process.env, DREAMLOOM_USER_DATA_DIR: workDir } as Record<string, string | undefined>
  delete env.DREAMLOOM_WEB_DEV_URL
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${join(workDir, 'profile')}`],
    env: launchEnv(env),
  }).catch(async (error) => {
    await rm(workDir, { recursive: true, force: true })
    throw error
  })
  const child = app.process()
  let exitedNormally = false
  let inspectedPage: Page | undefined
  const browserErrors: string[] = []
  try {
    const page = inspectedPage = await app.firstWindow()
    page.setDefaultTimeout(25_000)
    page.on('pageerror', (error) => browserErrors.push(error.message))
    await expect(page.locator('#root nav').first()).toBeVisible()
    const { dramaId, sceneId, nextSceneId } = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const res = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!res.ok) throw new Error(await res.text())
        return res.json()
      }
      const drama = await create('/api/dramas', 'IPC drama')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'IPC scene')
      const nextDrama = await create('/api/dramas', 'Second IPC drama')
      const next = await create(`/api/dramas/${nextDrama.id}/scenes3d`, 'Second IPC scene')
      localStorage.setItem('dreamloom-language', 'en')
      localStorage.setItem('theme', 'dark')
      localStorage.setItem('dreamloom-accent-color', 'purple')
      return { dramaId: drama.id as string, sceneId: scene.id as string, nextSceneId: next.scene.id as string }
    })
    const scenePath = `/api/dramas/${dramaId}/scenes3d/${sceneId}`
    const stageHash = `#/stage/${sceneId}`
    const listHash = `#/dramas/${dramaId}/stage`
    const assets = await page.evaluate(async () => Promise.all([
      '/draco/draco_decoder_gltf.wasm',
      '/camera-studio-catalog/models/LowPoly%20Modular%20-%20Block_0_5.glb',
    ].map(async (url) => {
      const response = await fetch(url)
      return { status: response.status, bytes: (await response.arrayBuffer()).byteLength }
    })))
    expect(assets.every(({ status, bytes }) => status === 200 && bytes > 1_000)).toBe(true)

    const readScene = () => page.evaluate(async (path) => (await (await fetch(path)).json()).scene, scenePath)
    await page.reload()
    await page.evaluate((hash) => { location.hash = hash }, stageHash)

    const addCamera = await addCommand(page, 'Add', 'camera', 'Add camera')
    await expect(addCamera).toBeVisible()
    const studioAccent = () => page.getByTestId('stage-editor').evaluate(
      (editor) => getComputedStyle(editor).getPropertyValue('--cs-theme-accent').trim(),
    )
    await expect.poll(studioAccent).toBe('#eeeeec')
    await addCamera.click()
    await expect.poll(async () => (await readScene()).revision).toBeGreaterThan(1)
    const original = await readScene()
    expect(original.state).toBeTruthy()
    await studioButton(page, 'Close scene').click()
    await expect.poll(() => new URL(page.url()).hash).toBe(listHash)

    await page.evaluate((hash) => { location.hash = hash }, stageHash)
    await expect(studioButton(page, 'Export')).toBeEnabled()
    await expect.poll(studioAccent).toBe('#eeeeec')
    expect((await readScene()).state).toEqual(original.state)
    await (await addCommand(page, 'Add', 'model', 'Add model')).click()
    const modelPicker = page.getByRole('dialog')
    const changeLanguage = async (close: string, locale: string) => {
      await page.keyboard.press('Escape')
      await expect(modelPicker).toBeHidden()
      await studioButton(page, close).click()
      await expect.poll(() => new URL(page.url()).hash).toBe(listHash)
      await page.evaluate(language => localStorage.setItem('dreamloom-language', language), locale)
      await page.reload()
      await page.evaluate(hash => { location.hash = hash }, stageHash)
    }
    await expect(modelPicker).toHaveAccessibleName('Add model')
    await expect(modelPicker.getByRole('searchbox', { name: 'Search folders or models' })).toBeVisible()
    if (process.platform === 'linux') await clickNativeMenu(app, 'camera-locale-ja')
    else {
      await changeLanguage('Close scene', 'ja')
      await (await addCommand(page, '追加', 'model', 'モデルを追加')).click()
    }
    await expect(modelPicker).toHaveAccessibleName('モデルを追加')
    const japaneseSearch = modelPicker.getByRole('searchbox', { name: 'フォルダーまたはモデルを検索' })
    await japaneseSearch.fill('椅子 21')
    await modelPicker.getByRole('button', { name: /家具・小物/ }).click()
    await expect(modelPicker.getByRole('button', { name: '椅子 21を配置' })).toBeVisible()
    await modelPicker.getByRole('button', { name: 'フォルダー一覧に戻る' }).click()
    await japaneseSearch.clear()
    await page.keyboard.press('Escape')
    await studioButton(page, '表示').click()
    await expect(page.getByRole('menuitemcheckbox', { name: 'マンガモード' })).toBeVisible()
    await page.keyboard.press('Escape')
    await (await addCommand(page, '追加', 'model', 'モデルを追加')).click()
    if (process.platform === 'linux') await clickNativeMenu(app, 'camera-locale-zh')
    else {
      await changeLanguage('シーンを閉じる', 'zh-CN')
      await (await addCommand(page, '添加', 'model', '添加模型')).click()
    }
    await expect(modelPicker).toHaveAccessibleName('添加模型')
    await expect(modelPicker.getByRole('searchbox', { name: '搜索目录或模型' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modelPicker).toBeHidden()
    await verifyCameraMenu(page)
    await expect(studioButton(page, 'Add camera')).toHaveCount(0)

    await studioButton(page, '相机视图').click()
    const preview = page.locator('.cs-camera-frame')
    await studioButton(page, '显示').click()
    const manga = page.getByRole('menuitemcheckbox', { name: '漫画模式' })
    await expect(preview).toBeVisible()
    await expect(manga.locator('svg[width="17"]')).toBeVisible()
    await expect(manga).toHaveAttribute('aria-checked', 'false')
    await manga.click()
    await expect(manga).toHaveAttribute('aria-checked', 'true')
    await manga.click()
    await expect(manga).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('Escape')
    await studioButton(page, '相机视图').click()
    await expect(preview).toBeHidden()

    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => { throw new Error('Scene exports should use the media library') }
    })
    const exports = () => page.evaluate(async (sourceDrama) => {
      const response = await fetch('/api/media-library?kind=all')
      if (!response.ok) throw new Error(await response.text())
      const { entries } = await response.json() as { entries: {
        dramaId: string; kind: 'image' | 'video'; title: string; directoryIds: string[]; members: { assetId: string }[]
      }[] }
      return entries.filter((entry) => entry.dramaId === sourceDrama)
    }, dramaId)
    const exportCount = async (kind: 'image' | 'video') => (await exports()).filter((entry) => entry.kind === kind).length
    const directoryName = '场景导出验收'
    const exportMedia = async (name: string) => {
      await studioButton(page, '导出').click()
      await page.getByText(name, { exact: true }).click()
    }
    const chooseLibrary = page.getByRole('dialog', { name: /导出图片|导出视频/ }).getByRole('button', { name: '保存到媒体库' })
    const collectionDialog = page.getByRole('dialog', { name: '保存到媒体库' })
    const confirmCollection = collectionDialog.getByRole('button', { name: '确认收录' })
    await exportMedia('导出图片')
    await chooseLibrary.click({ timeout: 60_000 })
    await collectionDialog.getByRole('button', { name: '新建目录' }).click()
    await collectionDialog.getByRole('textbox', { name: '目录名称' }).fill(directoryName)
    await collectionDialog.getByRole('button', { name: '保存', exact: true }).click()
    const directory = collectionDialog.getByRole('button', { name: directoryName })
    await expect(directory).toHaveAttribute('aria-pressed', 'true')
    await confirmCollection.click()
    await expect(collectionDialog).toBeHidden()
    await expect.poll(() => exportCount('image')).toBe(1)
    const [directoryId] = (await exports())[0]!.directoryIds
    expect(directoryId).toBeTruthy()

    if (process.platform === 'linux') await clickNativeMenu(app, 'camera-export-image')
    else await exportMedia('导出图片')
    await chooseLibrary.click({ timeout: 60_000 })
    await confirmCollection.click()
    await expect(collectionDialog).toBeHidden()
    await expect.poll(() => exportCount('image')).toBe(2)
    if (process.platform === 'linux') await clickNativeMenu(app, 'camera-export-video')
    else await exportMedia('导出视频')
    await chooseLibrary.click({ timeout: 60_000 })
    await directory.click({ timeout: 60_000 })
    await confirmCollection.click()
    await expect(collectionDialog).toBeHidden()
    await expect.poll(() => exportCount('video')).toBe(1)
    await exportMedia('导出视频')
    await chooseLibrary.click({ timeout: 60_000 })
    await confirmCollection.click({ timeout: 60_000 })
    await expect(collectionDialog).toBeHidden()
    await expect.poll(() => exportCount('video')).toBe(2)

    const savedExports = await exports()
    for (const kind of ['image', 'video'] as const) {
      const entries = savedExports.filter((entry) => entry.kind === kind)
      expect(entries.map(({ directoryIds }) => directoryIds)).toEqual(expect.arrayContaining([[], [directoryId]]))
    }
    for (const entry of savedExports) {
      expect(entry.members).toHaveLength(1)
      const { length, header } = await page.evaluate(async ({ dramaId, members }) => {
        const response = await fetch(`/api/dramas/${dramaId}/assets/${members[0]!.assetId}`)
        if (!response.ok) throw new Error(await response.text())
        const bytes = new Uint8Array(await response.arrayBuffer())
        return { length: bytes.length, header: Array.from(bytes.subarray(0, 8)) }
      }, entry)
      expect(length).toBeGreaterThan(100)
      const bytes = Buffer.from(header)
      if (entry.kind === 'image') {
        expect(entry.title).toMatch(/\.png$/)
        expect(bytes.toString('hex')).toBe('89504e470d0a1a0a')
      } else if (entry.title.endsWith('.mp4')) expect(bytes.subarray(4, 8).toString()).toBe('ftyp')
      else {
        expect(entry.title).toMatch(/\.webm$/)
        expect(bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3')
      }
    }

    await page.mouse.move(12, 160)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })

    // Fail from the main process's storage request until the test restores it.
    await app.evaluate((_electron, path) => {
      const nativeFetch = globalThis.fetch
      Object.assign(globalThis, { restoreCameraFetch: () => { globalThis.fetch = nativeFetch } })
      globalThis.fetch = (input, init) =>
        init?.method === 'PATCH' && new URL(String(input)).pathname === path
          ? Promise.resolve(Response.json({ error: { message: 'Camera save unavailable' } }, { status: 503 }))
          : nativeFetch(input, init)
    }, scenePath)
    await (await addCommand(page, '添加', 'anchor', '添加锚点')).click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    await expect(page.getByTestId('stage-save-status')).toHaveAttribute('data-save-status', 'error')
    expect(page.isClosed()).toBe(false)
    expect(new URL(page.url()).hash).toBe(stageHash)
    expect((await readScene()).revision).toBe(original.revision)
    await app.evaluate(() => {
      const testGlobal = globalThis as typeof globalThis & { restoreCameraFetch(): void }
      testGlobal.restoreCameraFetch()
    })
    await studioButton(page, '重试').press('Enter')
    await expect.poll(() => new URL(page.url()).hash).toBe(listHash)
    await expect.poll(async () => (await readScene()).revision).toBeGreaterThan(original.revision)
    await page.mouse.move(12, 160)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })

    await page.evaluate((hash) => { location.hash = hash }, stageHash)
    await expect(page.getByText('编辑器加载中…', { exact: true })).toBeHidden()
    await verifyCameraMenu(page)
    await expect(studioButton(page, '导出')).toBeEnabled()
    const anchors = page.getByRole('region', { name: '场景对象' })
      .getByRole('listitem').filter({ hasText: /^Anchor \d+$/ })
    await expect(anchors).toHaveCount(1)
    const beforeSwitch = await readScene()
    await (await addCommand(page, '添加', 'anchor', '添加锚点')).click()
    await expect(anchors).toHaveCount(2)
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, nextSceneId)
    await expect(page.getByTestId('stage-editor')).toHaveAttribute('data-stage-editor', nextSceneId)
    await verifyCameraMenu(page)
    await expect.poll(async () => (await readScene()).revision).toBeGreaterThan(beforeSwitch.revision)
    expect(browserErrors).toEqual([])
    await app.close()
    exitedNormally = true
  } catch (error) {
    if (inspectedPage && !inspectedPage.isClosed()) {
      const body = await inspectedPage.locator('body').innerText({ timeout: 2_000 }).catch(() => '')
      console.error('Camera Studio page', inspectedPage.url(), body.slice(0, 1500), browserErrors)
    }
    throw error
  } finally {
    if (!exitedNormally && child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve())
        child.kill('SIGKILL')
      })
    }
    await rm(workDir, { recursive: true, force: true })
  }
})
