import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { decodeGlb, encodeGlb, readGltfAnimation, writeGltfAnimation } from '../gltf/index'
import { prepareImport } from '../workflow/index'
import { templateClip, templates } from './template-motion'

const [previewUrl, motions, models, output] = process.argv.slice(2)
assert.ok(previewUrl && motions && models && output, '参数依次为预览地址、模板动作目录、参考模型目录、截图目录')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  for (const fixture of templates) {
    const [bytes, target, asset] = await Promise.all([
      readFile(join(models, fixture.rig + '.glb')),
      readFile(join(models, fixture.rig + '-mixamo.glb')),
      readFile(join(motions, fixture.clip + '.uasset')),
    ])
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.referenceHash)
    const reference = decodeGlb(bytes)
    const input = templateClip(asset, fixture, reference)
    const animation = readGltfAnimation(input.json, [input.binary], 0)
    const session = prepareImport(input, decodeGlb(target), { sourceUnitScale: 1, sampleRate: 30, sourceReference: reference })
    const [item] = session.items
    assert.ok(item && !item.error, item?.error)
    const page = await browser.newPage({ viewport: { width: 1040, height: 600 }, deviceScaleFactor: 1 })
    const frames = [encodeGlb(writeGltfAnimation(reference, animation)), session.preview(item.id)]
    await page.route('**/validation-rig-*.glb', async route => {
      const index = Number(new URL(route.request().url()).pathname.match(/(\d+)\.glb$/)![1])
      await route.fulfill({ body: Buffer.from(frames[index]!), contentType: 'model/gltf-binary' })
    })
    await page.goto(previewUrl)
    await page.evaluate(async ({ name, frame }) => {
      const viewerModule = new URL('./viewer.js', location.href).href
      const { createViewer } = await import(viewerModule)
      const panel = document.createElement('article')
      document.body.replaceChildren(panel)
      panel.style.cssText = 'background:#212a32;color:#fff;display:flex;width:1040px;height:600px;font:18px system-ui'
      await Promise.all(['UE5 原骨架', 'Mixamo 目标骨架'].map(async (label, i) => {
        const section = document.createElement('section')
        section.style.cssText = 'padding:0;border:0;width:520px'
        const caption = document.createElement('div')
        caption.style.cssText = 'padding:14px 20px;background:#17212a'
        caption.textContent = name + ' · ' + label + ' · 第 ' + frame + ' 帧（从 0 计）'
        const canvas = document.createElement('canvas')
        canvas.style.cssText = 'display:block;width:520px;height:540px'
        section.append(caption, canvas)
        panel.append(section)
        const viewer = createViewer(canvas, () => {})
        const file = await fetch('/validation-rig-' + i + '.glb')
        await viewer.show(new Uint8Array(await file.arrayBuffer()), 'animation')
        viewer.seek(frame / 30)
        canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: i === 0 ? 120 : 360, cancelable: true }))
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      }))
    }, { name: fixture.clip, frame: fixture.rig === 'manny' ? 4 : 6 })
    await page.locator('article').screenshot({ path: join(output, fixture.rig + '-walk.png') })
    await page.close()
  }
} finally {
  await browser.close()
}
