import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { readDownload } from '../validation/read-download.mjs'

const assets = fileURLToPath(new URL('../../../apps/web/', import.meta.url))
const model = join(assets, 'public/mannequins/manny-mixamo.glb')
const walk = join(assets, 'node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Start Walking.glb')
const work = await mkdtemp(join(tmpdir(), 'skeleton-preview-test-'))
function unpack(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
  const end = 20 + bytes.readUInt32LE(12)
  return { json: JSON.parse(bytes.toString('utf8', 20, end)), binary: bytes.subarray(end + 8) }
}
function firstSample(document, index) {
  const accessor = document.json.accessors[index]
  const view = document.json.bufferViews[accessor.bufferView]
  assert.equal(accessor.componentType, 5126)
  const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type]
  assert.ok(width)
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  return Array.from({ length: width }, (_, i) => document.binary.readFloatLE(start + 4 * i))
}
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 1040, height: 760 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const el = id => page.locator('#' + id)
  const source = page.getByLabel('源资产文件', { exact: true })
  const canvas = page.locator('canvas')
  const ready = async () => {
    try { await expect(el('confirm')).toBeEnabled({ timeout: 30000 }) }
    catch (error) { throw new Error(await el('status').innerText(), { cause: error }) }
  }
  async function exported() {
    await el('confirm').click()
    const downloading = page.waitForEvent('download')
    await el('download').click()
    const download = await downloading
    const { output, manifest, files } = await readDownload(download)
    return { ...unpack(output), manifest, files }
  }
  await page.goto(process.argv[2] ?? 'http://127.0.0.1:4173/')
  await page.getByLabel('目标模型文件', { exact: true }).setInputFiles(model)
  await source.setInputFiles(model)
  await el('prepare').click()
  await ready()
  await expect(el('posing')).toBeVisible()
  const bone = el('bone').locator('option').filter({ hasText: /^mixamorigLeftArm$/ })
  await el('bone').selectOption(await bone.getAttribute('value'))
  const rest = await canvas.screenshot()
  await page.getByLabel('Z（°）', { exact: true }).fill('65')
  assert.notDeepEqual(rest, await canvas.screenshot())
  await el('restore').click()
  assert.deepEqual(rest, await canvas.screenshot())
  assert.equal((await exported()).json.skins.length, 1)
  await el('cancel').click()
  await expect(el('download')).toBeDisabled()
  await expect(el('items').getByRole('button')).toBeDisabled()
  console.log('通过：Manny 模型、关节试摆、姿势重置、确认、下载、取消')

  const motion = unpack(await readFile(walk))
  const pose = structuredClone(motion.json.animations[0])
  pose.name = '步行首帧'
  for (const sampler of pose.samplers) {
    for (const key of ['input', 'output']) {
      const accessor = structuredClone(motion.json.accessors[sampler[key]])
      accessor.count = 1
      if (key === 'input') accessor.max = [...accessor.min]
      sampler[key] = motion.json.accessors.push(accessor) - 1
    }
  }
  motion.json.animations.push(pose)
  motion.json.buffers[0].uri = 'walk.bin'
  await source.setInputFiles([
    { name: 'walk.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from(JSON.stringify(motion.json)) },
    { name: 'walk.bin', mimeType: 'application/octet-stream', buffer: motion.binary },
  ])
  await el('scale').fill('0.01')
  await el('prepare').click()
  await ready()
  await expect(el('transport')).toBeVisible()
  const first = await canvas.screenshot()
  await el('next').click()
  assert.equal(await el('timeline').inputValue(), '1')
  await el('previous').click()
  assert.equal(await el('timeline').inputValue(), '0')
  await el('play').click()
  await expect(el('timeline')).not.toHaveValue('0')
  await el('play').click()
  const paused = await el('timeline').inputValue()
  const pausedImage = await canvas.screenshot()
  assert.notDeepEqual(first, pausedImage)
  assert.equal(await el('timeline').inputValue(), paused)
  await el('loop').uncheck()
  await el('timeline').focus()
  await page.keyboard.press('End')
  await el('previous').click()
  await el('play').click()
  await expect(el('play')).toHaveText('播放')
  assert.equal(await el('timeline').inputValue(), await el('timeline').getAttribute('max'))
  await el('loop').check()
  await el('previous').click()
  await el('play').click()
  await expect(el('play')).toHaveText('暂停')
  await expect.poll(async () => Number(await el('timeline').inputValue())).toBeLessThan(Number(await el('timeline').getAttribute('max')) - 2)
  await el('play').click()
  const clip = await exported()
  assert.ok(clip.json.meshes.length && clip.json.animations[0].channels.length)
  await el('items').getByRole('button', { name: /步行首帧/ }).click()
  await ready()
  await expect(el('title')).toContainText('静态姿势')
  await expect(el('transport')).toBeHidden()
  assert.ok((await exported()).json.animations.length)
  await el('input-kind').selectOption('pose')
  await el('prepare').click()
  await ready()
  await expect(el('title')).toContainText('静态姿势')
  await expect(el('title')).toContainText(clip.manifest.item.name)
  await expect(el('transport')).toBeHidden()
  const frozen = await exported()
  assert.equal(frozen.manifest.parameters.inputKind, 'pose')
  assert.equal(frozen.manifest.item.kind, 'pose')
  assert.deepEqual(frozen.manifest.source, clip.manifest.source)
  assert.equal(frozen.json.animations.length, 1)
  const original = clip.json.animations[0]
  const snapshot = frozen.json.animations[0]
  assert.ok(original.samplers.some(sampler => clip.json.accessors[sampler.input].count > 1))
  assert.deepEqual(snapshot.channels.map(channel => channel.target), original.channels.map(channel => channel.target))
  let maxError = 0
  for (const [index, channel] of snapshot.channels.entries()) {
    const sampler = snapshot.samplers[channel.sampler]
    const expected = original.samplers[original.channels[index].sampler]
    assert.equal(frozen.json.accessors[sampler.input].count, 1)
    assert.equal(frozen.json.accessors[sampler.output].count, 1)
    assert.deepEqual(firstSample(frozen, sampler.input), [0])
    const actualValues = firstSample(frozen, sampler.output)
    const expectedValues = firstSample(clip, expected.output)
    assert.equal(actualValues.length, expectedValues.length)
    for (const [i, value] of actualValues.entries()) {
      maxError = Math.max(maxError, Math.abs(value - expectedValues[i]))
    }
  }
  assert.ok(maxError < 1e-6, `静态姿势与动作首帧的最大分量误差为 ${maxError}`)
  console.log(`通过：ZIP 回读 ${snapshot.channels.length} 条静态首帧轨道，最大分量误差 ${maxError}`)
  await el('input-kind').selectOption('auto')
  await el('motion').selectOption('in-place')
  await expect(el('items').getByRole('button')).toHaveCount(0)
  await expect(el('download')).toBeDisabled()
  console.log('通过：真实步行动作、画面变化、播放暂停、逐帧、循环、末帧、单帧姿势和逐项下载')

  const textured = unpack(await readFile(model))
  const directory = join(work, 'character')
  await mkdir(join(directory, 'maps'), { recursive: true })
  const png = Buffer.from(await page.evaluate(() => {
    const sample = document.createElement('canvas')
    sample.width = sample.height = 2
    const context = sample.getContext('2d')
    context.fillStyle = '#387cba'
    context.fillRect(0, 0, 2, 2)
    return sample.toDataURL('image/png').split(',')[1]
  }), 'base64')
  textured.json.buffers[0].uri = 'body.bin'
  textured.json.images = [{ uri: 'maps/body%20color.png' }]
  textured.json.textures = [{ source: 0 }]
  textured.json.materials[0].pbrMetallicRoughness ??= {}
  textured.json.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 }
  await writeFile(join(directory, 'maps/body color.png'), png)
  await writeFile(join(directory, 'body.bin'), textured.binary)
  await writeFile(join(directory, 'unrelated.txt'), '不应归档')
  await writeFile(join(directory, 'body.gltf'), JSON.stringify(textured.json))
  await source.setInputFiles(join(directory, 'body.gltf'))
  await el('prepare').click()
  await expect(el('status')).toContainText('body.bin')
  await page.getByLabel('源资产目录', { exact: true }).setInputFiles(directory)
  await el('scale').fill('1')
  await page.evaluate(() => {
    document.getElementById('prepare').click()
    const fps = document.getElementById('fps')
    fps.value = '24'
    fps.dispatchEvent(new Event('input'))
    document.getElementById('prepare').click()
  })
  await ready()
  const saved = await exported()
  assert.deepEqual(saved.manifest.source.files.map(file => file.path).sort(), [
    'source/character/body.bin', 'source/character/body.gltf', 'source/character/maps/body color.png',
  ])
  assert.deepEqual(Buffer.from(saved.files['source/character/maps/body color.png']), png)
  assert.equal(saved.files['source/character/unrelated.txt'], undefined)
  const image = saved.json.images[0]
  assert.equal(image.mimeType, 'image/png')
  assert.equal(image.uri, undefined)
  const view = saved.json.bufferViews[image.bufferView]
  assert.deepEqual(saved.binary.subarray(view.byteOffset, view.byteOffset + view.byteLength), png)
  await page.evaluate(() => {
    document.querySelector('#items button').click()
    const scale = document.getElementById('scale')
    scale.value = '0.5'
    scale.dispatchEvent(new Event('input'))
  })
  await page.waitForLoadState('networkidle')
  await expect(el('items').getByRole('button')).toHaveCount(0)
  await expect(el('confirm')).toBeDisabled()
  await expect(el('download')).toBeDisabled()
  await expect(el('empty')).toBeVisible()
  console.log('通过：目录相对路径、缺失资源报错、下载图片逐字节一致、并发读取与载入期间参数失效')
  if (process.argv[3]) {
    for (const [name, rig] of [['MM_Walk_Fwd', 'manny'], ['MF_Walk_Fwd', 'quinn']]) {
      const referencePath = join(assets, 'public/mannequins', rig + '.glb')
      const referenceHash = createHash('sha256').update(await readFile(referencePath)).digest('hex')
      await page.getByLabel('源参考模型（可选）文件', { exact: true }).setInputFiles(referencePath)
      await source.setInputFiles(join(process.argv[3], name + '.glb'))
      await page.getByLabel('目标模型文件', { exact: true }).setInputFiles(join(assets, 'public/mannequins', rig + '-mixamo.glb'))
      await el('scale').fill('1')
      await el('fps').fill('30')
      await el('motion').selectOption('preserve')
      await el('contact-foot').selectOption('left')
      await el('prepare').click()
      await ready()
      await expect(el('title')).toContainText(name)
      const initial = await canvas.screenshot()
      await el('timeline').fill('15')
      assert.notDeepEqual(initial, await canvas.screenshot())
      const output = await exported()
      assert.ok(output.json.meshes.length && output.json.animations[0].channels.length)
      assert.equal(output.manifest.referenceSha256, referenceHash)
      assert.deepEqual(JSON.parse(output.manifest.parameters.footContacts), [{ foot: 'left', start: 0, end: 0.1 }])
      console.log('通过：UE5 原生动作', name, '浏览器预览、第 15 帧和确认下载')
    }
    await source.setInputFiles(join(assets, 'public/mannequins/quinn.glb'))
    await el('input-kind').selectOption('pose')
    await el('contact-foot').selectOption('')
    await el('prepare').click()
    await ready()
    const poseArchive = await exported()
    assert.equal(poseArchive.manifest.item.kind, 'pose')
    assert.equal(poseArchive.manifest.parameters.inputKind, 'pose')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await rm(work, { recursive: true, force: true })
}
