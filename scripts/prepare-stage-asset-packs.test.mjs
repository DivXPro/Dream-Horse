import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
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
    const models = catalog.packs.find((pack) => pack.id === 'studio-models')
    assert.ok(animations.categories.length > 1)
    assert.ok(poses.categories.length > 1)
    assert.ok(animations.categories.reduce((count, category) => count + category.count, 0) > 500)
    assert.equal(poses.categories.reduce((count, category) => count + category.count, 0), 180)
    const characterCategory = models.categories.find((category) => category.name === 'Studio')
    assert.ok(characterCategory)
    const characterFile = join(output, 'releases', `${models.id}-v${models.version}`, characterCategory.asset)
    const characters = JSON.parse(gunzipSync(readFileSync(characterFile))).entries
    for (const name of ['Female', 'Male']) {
      const character = characters.find((entry) => entry.name === name)
      assert.ok(character)
      assert.equal(character.rig, 'rig-16a71e249f45355b')
    }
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
    assert.equal(hand.categories.reduce((total, item) => total + item.count, 0), 112)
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
    for (const side of ['left', 'right']) {
      const entry = payload.entries.find((item) => item.file.endsWith(`/foundation-relaxed-${side}.pose.glb`))
      assert.ok(entry)
      assert.deepEqual(
        Buffer.from(payload.files[entry.thumbnail], 'base64'),
        readFileSync(new URL(`./stage-asset-thumbnails/foundation-relaxed-${side}.png`, import.meta.url)),
      )
    }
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
      const thumbnail = foundationPayload.entries[index].thumbnail
      assert.ok(thumbnail)
      assert.ok(foundationPayload.files[thumbnail])
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})


test('includes generated body thumbnails and existing hand thumbnails in pose releases', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pose-thumbnails-'))
  try {
    const thumbs = join(root, 'thumbs')
    mkdirSync(thumbs)
    const source = readFileSync(new URL('../apps/web/node_modules/@dreamerbird/camera-studio/dist/assetLibrary/seedPoses.js', import.meta.url))
    const { seedPoses } = await import(`data:text/javascript;base64,${source.toString('base64')}`)
    for (const pose of seedPoses) writeFileSync(join(thumbs, `${pose.key}.png`), `preview-${pose.key}`)
    const output = join(root, 'packs')
    const catalog = await prepareStageAssetPacks(output, '1.4.0', 'all', { thumbnailDirectory: thumbs })
    const requireFromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url))
    const studioRoot = join(dirname(requireFromWeb.resolve('@dreamerbird/camera-studio')), '..')
    for (const pack of catalog.packs) {
      for (const category of pack.categories) {
        const payload = JSON.parse(gunzipSync(readFileSync(join(output, 'releases', `${pack.id}-v1.4.0`, category.asset))))
        for (const entry of payload.entries) {
          if (pack.id === 'dreamhorse-hand' || entry.file.includes('/stand-relaxed.pose.glb')) {
            assert.ok(entry.thumbnail, `${entry.name} should have a thumbnail`)
            assert.ok(payload.files[entry.thumbnail])
            if (entry.file.endsWith('/stand-relaxed.pose.glb')) {
              assert.equal(Buffer.from(payload.files[entry.thumbnail], 'base64').toString(), 'preview-stand-relaxed')
            }
            if (entry.file.endsWith('/qbx-hands-01-base-base-l.pose.glb')) {
              const original = readFileSync(join(studioRoot, 'assets', 'poseThumbs', 'qbx-hands-01-base-base-l.png'))
              assert.deepEqual(Buffer.from(payload.files[entry.thumbnail], 'base64'), original)
            }
          }
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
