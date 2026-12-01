import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

test('Camera Studio desktop restores snapshots, exports files and retries a failed close', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-camera-e2e-'))
  const env = { ...process.env, DREAMLOOM_USER_DATA_DIR: workDir } as Record<string, string | undefined>
  delete env.DREAMLOOM_WEB_DEV_URL
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${join(workDir, 'profile')}`],
    env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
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

    await expect(studioButton(page, 'Add camera')).toBeVisible()
    const studioAccent = () => page.getByTestId('stage-editor').evaluate(
      (editor) => getComputedStyle(editor).getPropertyValue('--cs-theme-accent').trim(),
    )
    await expect.poll(studioAccent).toBe('#eeeeec')
    await studioButton(page, 'Add camera').click()
    await expect.poll(async () => (await readScene()).revision).toBeGreaterThan(1)
    const original = await readScene()
    expect(original.state).toBeTruthy()
    await studioButton(page, 'Close scene').click()
    await expect.poll(() => new URL(page.url()).hash).toBe(listHash)

    await page.evaluate((hash) => { location.hash = hash }, stageHash)
    await expect(studioButton(page, 'Export image')).toBeEnabled()
    await expect.poll(studioAccent).toBe('#eeeeec')
    expect((await readScene()).state).toEqual(original.state)
    await studioButton(page, 'Add model').click()
    const modelPicker = page.getByRole('dialog')
    await expect(modelPicker).toHaveAccessibleName('Add model')
    await expect(modelPicker.getByRole('searchbox', { name: 'Search folders or models' })).toBeVisible()
    await clickNativeMenu(app, 'camera-locale-ja')
    await expect(modelPicker).toHaveAccessibleName('モデルを追加')
    const japaneseSearch = modelPicker.getByRole('searchbox', { name: 'フォルダーまたはモデルを検索' })
    await japaneseSearch.fill('椅子 21')
    await modelPicker.getByRole('button', { name: /家具・小物/ }).click()
    await expect(modelPicker.getByRole('button', { name: '椅子 21を配置' })).toBeVisible()
    await modelPicker.getByRole('button', { name: 'フォルダー一覧に戻る' }).click()
    await japaneseSearch.clear()
    await expect(page.getByRole('switch', { name: 'マンガモード' })).toBeVisible()
    await clickNativeMenu(app, 'camera-locale-zh')
    await expect(modelPicker).toHaveAccessibleName('添加模型')
    await expect(modelPicker.getByRole('searchbox', { name: '搜索目录或模型' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modelPicker).toBeHidden()
    await expect(studioButton(page, '添加相机')).toBeVisible()
    await expect(studioButton(page, 'Add camera')).toHaveCount(0)

    await studioButton(page, '画中画').click()
    const preview = page.locator('.cs-preview-frame')
    const manga = page.getByRole('switch', { name: '漫画模式' })
    await expect(preview).toBeVisible()
    await expect(manga.locator('svg circle')).toHaveCount(6)
    await manga.click()
    await expect(preview).toHaveAttribute('data-manga', '')
    await manga.click()
    await expect(preview).not.toHaveAttribute('data-manga')
    await studioButton(page, '画中画').click()

    // The real renderer runs exports and IPC. Only automate the native path picker.
    await app.evaluate(({ dialog }, directory) => {
      let index = 0
      dialog.showSaveDialog = async (_window: unknown, options?: Electron.SaveDialogOptions) => ({
        canceled: false,
        filePath: `${directory}/export-${++index}-${options?.defaultPath}`,
      })
    }, workDir)
    const exports = () => readdir(workDir).then((files) => files.filter((name) => /^export-.*\.(png|webm|mp4)$/.test(name)))
    await studioButton(page, '导出图片').click()
    await expect.poll(async () => (await exports()).length).toBe(1)
    await clickNativeMenu(app, 'camera-export-image')
    await expect.poll(async () => (await exports()).length).toBe(2)
    await clickNativeMenu(app, 'camera-export-video')
    await expect.poll(async () => (await exports()).length, { timeout: 60_000 }).toBe(3)
    await studioButton(page, '导出视频').click()
    await expect.poll(async () => (await exports()).length, { timeout: 60_000 }).toBe(4)

    for (const file of await exports()) {
      const bytes = await readFile(join(workDir, file))
      expect(bytes.byteLength).toBeGreaterThan(100)
      if (file.endsWith('.png')) expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      else if (file.endsWith('.mp4')) expect(bytes.subarray(4, 8).toString()).toBe('ftyp')
      else expect(bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    }

    // Fail from the main process's storage request until the test restores it.
    await app.evaluate((_electron, path) => {
      const nativeFetch = globalThis.fetch
      Object.assign(globalThis, { restoreCameraFetch: () => { globalThis.fetch = nativeFetch } })
      globalThis.fetch = (input, init) =>
        init?.method === 'PATCH' && new URL(String(input)).pathname === path
          ? Promise.resolve(Response.json({ error: { message: 'Camera save unavailable' } }, { status: 503 }))
          : nativeFetch(input, init)
    }, scenePath)
    await studioButton(page, '添加锚点').click()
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
    await expect(studioButton(page, '添加相机')).toBeVisible()
    await expect(studioButton(page, '导出图片')).toBeEnabled()
    const anchors = page.getByRole('region', { name: '场景对象' })
      .getByRole('listitem').filter({ hasText: /^Anchor \d+$/ })
    await expect(anchors).toHaveCount(1)
    const beforeSwitch = await readScene()
    await studioButton(page, '添加锚点').click()
    await expect(anchors).toHaveCount(2)
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, nextSceneId)
    await expect(page.getByTestId('stage-editor')).toHaveAttribute('data-stage-editor', nextSceneId)
    await expect(studioButton(page, '添加相机')).toBeVisible()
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
