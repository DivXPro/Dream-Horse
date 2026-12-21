import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { decodeGlb, encodeGlb } from '../gltf/index.ts'
import { templateClip, templates } from '../validation/template-motion.ts'
import { readDownload } from '../validation/read-download.mjs'

const [url, motions, models] = process.argv.slice(2)
assert.ok(url && motions && models, '请依次传入预览地址、原生 .uasset 目录和参考模型目录')
const require = createRequire(import.meta.url)
const resolveThree = name => pathToFileURL(require.resolve(name, {
  paths: [fileURLToPath(new URL('.', import.meta.url)), fileURLToPath(new URL('../../../apps/web/', import.meta.url))],
})).href
const { AnimationMixer, LoopOnce, Vector3 } = await import(resolveThree('three'))
const { GLTFLoader } = await import(resolveThree('three/addons/loaders/GLTFLoader.js'))
const additional = [
  ['MM_Run_Fwd', 58, 89, 'aff51ddb72b98d9cd2f4c1351f132dfcfde83d905f4f37d1f35b793b26c95b96'],
  ['MM_Jump', 27, 159, '771ad470861e3bec955b22c889d2b9acb844a6ae91565b0e647c7adace39878b'],
  ['MM_Fall_Loop', 91, 159, '732b4cb73137a34d510f774b0ab63934bf2ee5532b0333d401fa450f88e44010'],
  ['MM_Land', 27, 159, '24f34cf736992c09b7502185c3d71ef1c79278fb558dacc91fa494ecfe452fe5'],
  ['MM_Idle', 228, 89, '3d03e57ab6829b8f60cf19ba1ee5e0ac82e37e5429427edaad472fb473f71d1c'],
  ['MM_Walk_InPlace', 83, 159, '55a005cf4d673d8fcef1b93e2be270b8c47a8a82b7cbf895a915d27710d4a40b'],
  ['MF_Run_Fwd', 54, 159, '069b7d70641be0a4f2c0d9f0cb4662c796da0f2969c6f1297ae3e22dd3479026'],
  ['MF_Idle', 131, 159, '98c6ee27d23ad13b69cd51e466058ff8f75e55ec69ab78911d43eb2d54151022'],
]
const fixtures = new Map(templates.map(row => [row.clip, row]))
for (const [clip, keys, bones, sha256] of additional) {
  const rig = clip.startsWith('MM') ? 'manny' : 'quinn'
  if (!fixtures.has(clip)) fixtures.set(clip, { rig, clip, keys, bones, sha256,
    referenceHash: templates.find(row => row.rig === rig).referenceHash })
}

async function samples(bytes, names, keys) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  const clip = gltf.animations[0]
  assert.ok(Math.abs(clip.duration - (keys - 1) / 30) < 0.00001)
  const mixer = new AnimationMixer(gltf.scene)
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1).play()
  action.paused = true
  action.clampWhenFinished = true
  const nodes = names.map(name => gltf.scene.getObjectByName(name))
  assert.ok(nodes.every(Boolean))
  const paths = nodes.map(() => [])
  for (let frame = 0; frame < keys; frame++) {
    action.time = Math.min(clip.duration, frame / 30)
    mixer.update(0)
    nodes.forEach((node, i) => paths[i].push(node.getWorldPosition(new Vector3())))
  }
  return paths.map(path => path.map(point => point.clone().sub(path[0])))
}
function extent(path) {
  const heights = path.map(point => point.y)
  return { horizontal: Math.max(...path.map(point => Math.hypot(point.x, point.z))),
    vertical: Math.max(...heights) - Math.min(...heights) }
}
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(url)
  for (const fixture of fixtures.values()) {
    const reference = await readFile(join(models, fixture.rig + '.glb'))
    assert.equal(createHash('sha256').update(reference).digest('hex'), fixture.referenceHash)
    const raw = await readFile(join(motions, fixture.clip + '.uasset'))
    assert.equal(createHash('sha256').update(raw).digest('hex'), fixture.sha256)
    const input = encodeGlb(templateClip(raw, fixture, decodeGlb(reference)))
    const [root, pelvis] = await samples(input, ['root', 'pelvis'], fixture.keys)
    await page.getByLabel('目标模型文件', { exact: true }).setInputFiles(join(models, fixture.rig + '-mixamo.glb'))
    await page.getByLabel('源资产文件', { exact: true }).setInputFiles({
      name: fixture.clip + '.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from(input),
    })
    const stats = { clip: fixture.clip, keys: fixture.keys, root: extent(root), pelvis: extent(pelvis) }
    for (const mode of ['preserve', 'in-place']) {
      await page.locator('#motion').selectOption(mode)
      await page.locator('#prepare').click()
      try { await expect(page.locator('#confirm')).toBeEnabled({ timeout: 30000 }) }
      catch (error) { throw new Error(fixture.clip + ' ' + await page.locator('#status').innerText(), { cause: error }) }
      await page.locator('#timeline').fill(String(Math.floor(fixture.keys / 2)))
      await page.locator('#confirm').click()
      const downloading = page.waitForEvent('download')
      await page.locator('#download').click()
      const { output } = await readDownload(await downloading)
      const [hips] = await samples(output, ['mixamorigHips'], fixture.keys)
      const error = Math.max(...hips.map((point, index) =>
        mode === 'preserve' ? point.distanceTo(pelvis[index]) : point.length()))
      stats[mode] = { ...extent(hips), error }
      assert.ok(error < 0.001, fixture.clip + ' ' + mode + ' ' + JSON.stringify(stats))
    }
    console.log(JSON.stringify(stats))
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
