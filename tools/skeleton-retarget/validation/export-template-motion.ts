import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { decodeGlb, encodeGlb } from '../gltf/index'
import { templateClip, templates } from './template-motion'

const [assetPath, referencePath, outputPath] = process.argv.slice(2)
assert.ok(assetPath && referencePath && outputPath, '参数依次为模板 .uasset、原版参考模型 GLB、输出 GLB')
const [asset, reference] = await Promise.all([readFile(assetPath), readFile(referencePath)])
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const fixture = templates.find(row => row.sha256 === hash(asset))
assert.ok(fixture, '动作文件指纹不匹配')
assert.equal(hash(reference), fixture.referenceHash, '参考模型与动作不匹配')
const clip = templateClip(asset, fixture, decodeGlb(reference))
await writeFile(outputPath, encodeGlb(clip), { flag: 'wx' })
