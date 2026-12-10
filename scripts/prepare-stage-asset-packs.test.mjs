import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { test } from 'node:test'
import { prepareStageAssetPacks } from './prepare-stage-asset-packs.mjs'

test('builds versioned categories from all shipped motions and poses', async () => {
  const root = mkdtempSync(join(tmpdir(), 'stage-pack-build-'))
  try {
    const output = join(root, 'packs')
    const catalog = await prepareStageAssetPacks(output)
    const animations = catalog.packs.find((pack) => pack.id === 'mixamo')
    const poses = catalog.packs.find((pack) => pack.id === 'general-poses')
    assert.ok(animations.categories.length > 1)
    assert.ok(poses.categories.length > 1)
    assert.ok(animations.categories.reduce((count, category) => count + category.count, 0) > 500)
    assert.equal(poses.categories.reduce((count, category) => count + category.count, 0), 180)
    for (const pack of catalog.packs) {
      const category = pack.categories[0]
      const file = join(output, 'releases', `${pack.id}-v${pack.version}`, category.asset)
      const payload = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'))
      assert.equal(payload.entries.length, category.count)
      assert.equal(payload.entries[0].kind, pack.kind)
      if (pack.kind === 'pose') assert.deepEqual(payload.entries[0].coordinateSystem, { version: 1, space: 'legacy-y-bot' })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rejects malformed release versions before writing files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'stage-pack-version-'))
  try {
    await assert.rejects(prepareStageAssetPacks(join(root, 'packs'), '../bad'), /version/i)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('builds separate DreamHorse Pose and DreamHorse Hand plugins in the same catalog', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dreamhorse-pose-build-'))
  try {
    const output = join(root, 'poses')
    const catalog = await prepareStageAssetPacks(output, '1.0.0', 'all')
    assert.equal(catalog.packs.length, 2)
    const [pack, hand] = catalog.packs
    assert.equal(pack.id, 'dreamhorse-pose')
    assert.equal(pack.name, 'DreamHorse Pose')
    assert.equal(pack.categories.reduce((total, item) => total + item.count, 0), 70)
    assert.equal(hand.id, 'dreamhorse-hand')
    assert.equal(hand.name, 'DreamHorse Hand')
    assert.equal(hand.categories.reduce((total, item) => total + item.count, 0), 110)
    for (const currentPack of catalog.packs) {
      for (const item of currentPack.categories) {
        const path = join(output, 'releases', `${currentPack.id}-v1.0.0`, item.asset)
        const entries = JSON.parse(gunzipSync(readFileSync(path))).entries
        for (const pose of entries) {
          assert.doesNotMatch(pose.name, /^(庆祝|打斗|双人|跳舞|健身|坠落|恐怖|海报|泳池|坐姿|站立|超级英雄|街头|瑜伽|社交|运动|随意站|基础|其他|手势|持握) · /)
          assert.ok(pose.nameI18n.en)
          assert.ok(pose.nameI18n['zh-CN'])
          if (currentPack.id === 'dreamhorse-hand') {
            assert.match(pose.nameI18n.en, / · (Left|Right) Hand$/)
            assert.match(pose.nameI18n['zh-CN'], / · (左手|右手)$/)
          }
        }
      }
    }
    const [category] = hand.categories
    const payload = JSON.parse(gunzipSync(readFileSync(join(output, 'releases', 'dreamhorse-hand-v1.0.0', category.asset))))
    const entry = payload.entries[0]
    const bytes = readFileSync(join(output, entry.file))
    assert.equal(entry.bones, undefined)
    assert.equal(payload.files[entry.file], bytes.toString('base64'))
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
    const gltf = JSON.parse(bytes.toString('utf8', 20))
    assert.equal(gltf.meshes, undefined)
    assert.equal(gltf.animations, undefined)
    assert.ok(gltf.nodes[0].children.length)
    const authored = gltf.nodes.filter((node) => node.extras?.poseChannels.length)
    assert.ok(authored.length)
    assert.ok(authored.every((node) => /Hand(Thumb|Index|Middle|Ring|Pinky)/.test(node.name)))
    const release = await prepareStageAssetPacks(join(root, 'public'), '1.0.0', 'foundation')
    assert.equal(release.packs[0].categories.reduce((total, item) => total + item.count, 0), 12)
    assert.equal(release.packs[1].categories.reduce((total, item) => total + item.count, 0), 2)
    const [foundationHands] = release.packs[1].categories
    const foundationPayload = JSON.parse(gunzipSync(readFileSync(join(root, 'public', 'releases', 'dreamhorse-hand-v1.0.0', foundationHands.asset))))
    for (const [index, side] of ['Left', 'Right'].entries()) {
      const file = readFileSync(join(root, 'public', foundationPayload.entries[index].file))
      const authored = JSON.parse(file.toString('utf8', 20)).nodes.filter((node) => node.extras?.poseChannels.length)
      assert.equal(authored.length, 15)
      assert.ok(authored.every((node) => node.name.startsWith(`mixamorig${side}Hand`)))
      assert.ok(foundationPayload.entries[index].nameI18n['zh-CN'].endsWith(index === 0 ? '· 左手' : '· 右手'))
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
