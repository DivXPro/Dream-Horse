import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { decodeGlb } from '../gltf/index'
import { inspectAsset, prepareImport } from '../workflow/index'

const web = new URL('../../../apps/web/', import.meta.url)
const assets = 'node_modules/@dreamerbird/camera-studio/assets/'
const load = (path: string) => decodeGlb(readFileSync(new URL(path, web)))
const manny = () => load('public/mannequins/manny-mixamo.glb')
const walk = () => load(assets + 'animations/Mixamo Start Walking.glb')
const options = { sourceUnitScale: 0.01, sampleRate: 12 }

it('将 X Bot 的两份蒙皮识别为同一骨架，保留多网格转换限制', () => {
  const { json } = load(assets + 'models/X Bot.glb')
  const skins = json.skins as { joints: number[] }[]
  expect(skins).toHaveLength(2)
  expect(skins[0]!.joints).toHaveLength(65)
  expect(skins[1]!.joints).toEqual(skins[0]!.joints)
  expect(inspectAsset(json)).toMatchObject({ profile: 'mixamo', skinned: true, diagnostics: [], skinIssues: expect.arrayContaining(['多个蒙皮网格']) })
  skins[1]!.joints.reverse()
  expect(inspectAsset(json).profile).toBe('mixamo')
})

it('继续拒绝 Y Bot 中使用不同关节节点的两套骨架', () => {
  expect(() => inspectAsset(load(assets + 'models/Y Bot.glb').json)).toThrow(/多个绑定骨架/)
})

it.each(['scale', 'matrix'] as const)('拒绝祖先节点通过 %s 镜像的源模型和目标模型', representation => {
  const mirrored = manny()
  const root = mirrored.json.nodes![0]!
  if (representation === 'scale') root.scale = [-1, 1, 1]
  else root.matrix = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const asset = inspectAsset(mirrored.json)
  expect(asset.canonical).toBe(false)
  expect(asset.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', code: 'mirrored_skeleton' }))
  const source = prepareImport(mirrored, manny(), { ...options, sourceUnitScale: 1 })
  expect(source.items[0]?.error).toMatch(/镜像/)
  const target = prepareImport(walk(), mirrored, options)
  expect(target.items[0]?.error).toBeTruthy()
  expect(() => target.confirm('clip-0')).toThrow()
})

it('仅在当前场景包含目标网格及其骨架时允许确认动作', () => {
  const target = manny()
  const scenes = target.json.scenes as { nodes: number[] }[]
  scenes.unshift({ nodes: [] })
  delete target.json.scene
  expect(inspectAsset(target.json)).toMatchObject({ hasMesh: false, canonical: false })
  const empty = prepareImport(walk(), target, options)
  expect(empty.items[0]?.error).toBeTruthy()
  expect(() => empty.confirm('clip-0')).toThrow()

  target.json.scene = 1
  expect(inspectAsset(target.json).canonical).toBe(true)
  const active = prepareImport(walk(), target, options)
  expect(decodeGlb(active.confirm('clip-0')).json.animations).toHaveLength(1)
})

it('拒绝默认场景中网格引用场景外关节的目标', () => {
  const target = manny()
  const nodes = target.json.nodes!
  const mesh = nodes.findIndex(node => 'skin' in node)
  nodes[0]!.children = nodes[0]!.children!.filter(child => child !== mesh)
  target.json.scenes = [{ nodes: [mesh] }, { nodes: [0] }]
  expect(inspectAsset(target.json).canonical).toBe(false)
  expect(prepareImport(walk(), target, options).items[0]?.error).toBeTruthy()
})
