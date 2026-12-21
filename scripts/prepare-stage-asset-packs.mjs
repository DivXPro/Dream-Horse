import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { encodePoseSkeletonGlb } from './pose-skeleton-glb.mjs'

const requireFromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url))
const studioRoot = resolve(dirname(requireFromWeb.resolve('@dreamerbird/workbench')), '..')
const libraryRoot = join(studioRoot, 'dist', 'scene', 'assetLibrary')
const assetsRoot = join(studioRoot, 'assets')

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function loadDataModule(file) {
  const source = await readFile(join(libraryRoot, file))
  return import(`data:text/javascript;base64,${source.toString('base64')}`)
}

function categoryId(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
  return `${slug || 'category'}-${hash(name).slice(0, 8)}`
}

function entryId(key) {
  return `entry-${hash(key).slice(0, 24)}`
}

function poseCategory(key) {
  if (key.startsWith('qbx-hands-')) {
    const group = key.split('-')[3]
    return `Hands ${group}`
  }
  if (key.startsWith('dpl-')) return `Dynamic ${key.split('-')[1]}`
  return 'Basic'
}

function foundationCategory(key) {
  if (['sit-chair', 'squat', 'kneel', 'lie-down'].includes(key)) return '地面与坐姿'
  if (['wave-right', 'cheer', 'point-forward', 'think'].includes(key)) return '全身手势'
  return '站立与步态'
}

const categoryNames = {
  '全身手势': ['Gestures', '全身手势'],
  '地面与坐姿': ['Floor and Sitting', '地面与坐姿'],
  '站立与步态': ['Standing and Walking', '站立与步态'],
  '基础手型': ['Basic Hands', '基础手型'],
  'Dynamic celebration': ['Celebration', '庆祝'],
  'Dynamic combat': ['Combat', '打斗'],
  'Dynamic couples': ['Couples', '双人'],
  'Dynamic dancing': ['Dancing', '跳舞'],
  'Dynamic exercise': ['Exercise', '健身'],
  'Dynamic falling': ['Falling', '坠落'],
  'Dynamic horror': ['Horror', '恐怖'],
  'Dynamic pinups': ['Pinups', '海报'],
  'Dynamic pool': ['Pool', '泳池'],
  'Dynamic sitting': ['Sitting', '坐姿'],
  'Dynamic socializing': ['Socializing', '社交'],
  'Dynamic sporting': ['Sports', '运动'],
  'Dynamic standing': ['Standing', '站立'],
  'Dynamic super': ['Superheroes', '超级英雄'],
  'Dynamic urban': ['Urban', '街头'],
  'Dynamic yoga': ['Yoga', '瑜伽'],
  'Hands base': ['Basic', '基础'],
  'Hands other': ['Other', '其他'],
  'Hands signs': ['Signs', '手势'],
  'Hands weapons': ['Holding', '持握'],
}

function groupEntry(groups, name, entry) {
  const group = groups.get(name) ?? new Map()
  group.set(entry.id, entry)
  groups.set(name, group)
}

async function buildPack(output, id, name, kind, groups, version) {
  const release = join(output, 'releases', `${id}-v${version}`)
  await mkdir(release, { recursive: true })
  const categories = []
  for (const [categoryName, sourceEntries] of [...groups].sort(([left], [right]) => left.localeCompare(right, 'en'))) {
    const entries = []
    const files = {}
    for (const source of sourceEntries.values()) {
      const { sourceFile, thumbnailFile, poseGlb, ...entry } = source
      if (sourceFile) {
        const folder = kind === 'model' ? 'models' : 'animations'
        const bytes = await readFile(join(assetsRoot, folder, basename(sourceFile)))
        entry.file = `${folder}/${hash(bytes)}.glb`
        files[entry.file] = bytes.toString('base64')
      }
      if (thumbnailFile) {
        const bytes = await readFile(thumbnailFile)
        entry.thumbnail = `thumbnails/${hash(bytes)}.png`
        files[entry.thumbnail] = bytes.toString('base64')
      }
      if (poseGlb) {
        const { key, bytes } = poseGlb
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) throw new Error(`Invalid pose file key: ${key}`)
        entry.file = `poses/${categoryId(categoryName)}/${key}.pose.glb`
        const path = join(output, entry.file)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, bytes, { flag: 'wx' })
        files[entry.file] = bytes.toString('base64')
      }
      entries.push(entry)
    }
    const bytes = gzipSync(JSON.stringify({ schemaVersion: 1, entries, files }), { level: 9 })
    const translated = id.startsWith('dreamhorse-') ? categoryNames[categoryName] : undefined
    const category = {
      id: categoryId(categoryName),
      name: translated?.[0] ?? categoryName,
      ...(translated && { nameI18n: { en: translated[0], 'zh-CN': translated[1] } }),
      asset: `${categoryId(categoryName)}.json.gz`,
      sha256: hash(bytes),
      size: bytes.length,
      count: entries.length,
    }
    await writeFile(join(release, category.asset), bytes, { flag: 'wx' })
    categories.push(category)
  }
  return { id, version, name, kind, categories }
}

export async function prepareStageAssetPacks(outputDirectory, version = '1.0.0', poseScope, { thumbnailDirectory } = {}) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error('Invalid release version')
  if (poseScope !== undefined && !['all', 'foundation'].includes(poseScope)) throw new Error('Invalid pose scope')
  const output = resolve(outputDirectory)
  const { seedAssetsManifest } = await loadDataModule('seedAssetsManifest.js')
  const { seedPoses } = await loadDataModule('seedPoses.js')
  const { seedPosesDpl } = poseScope === 'foundation' ? { seedPosesDpl: [] } : await loadDataModule('seedPosesDpl.js')
  const { seedPosesQbx } = poseScope === 'foundation' ? { seedPosesQbx: [] } : await loadDataModule('seedPosesQbx.js')
  const messagesSource = await readFile(join(studioRoot, 'dist', 'scene', 'poseNameMessages.js'))
  const { poseNameEn, poseNameZhCN } = await import(`data:text/javascript;base64,${messagesSource.toString('base64')}`)
  const rig = seedAssetsManifest.models.find((model) => model.key === 'y-bot')?.rig
  if (!rig) throw new Error('Built-in pose rig is missing')
  const thumbs = new Map(seedAssetsManifest.poseThumbs.map((item) => [item.key, item.file]))
  async function thumbnailFor(key) {
    const original = thumbs.get(key)
    if (original) return join(assetsRoot, 'poseThumbs', basename(original))
    if (key === 'foundation-relaxed-left' || key === 'foundation-relaxed-right') {
      return join(dirname(fileURLToPath(import.meta.url)), 'stage-asset-thumbnails', `${key}.png`)
    }
    if (!thumbnailDirectory) return undefined
    const path = join(thumbnailDirectory, `${key}.png`)
    try {
      await access(path)
      return path
    } catch (error) {
      if (error.code === 'ENOENT') return undefined
      throw error
    }
  }
  const motions = new Map()
  const models = new Map()
  for (const model of poseScope ? [] : seedAssetsManifest.models) {
    if (/^[XY] Bot$/i.test(model.name)) continue
    const { name, rig, boneCount, vertexCount, contentHash } = model
    const group = name.includes(' - ') ? name.split(' - ')[0] : 'Studio'
    groupEntry(models, group, {
      id: entryId(model.key), kind: 'model', name, rig, boneCount, vertexCount, contentHash, sourceFile: model.file,
    })
  }
  const poses = new Map()
  const hands = new Map()
  for (const animation of poseScope ? [] : seedAssetsManifest.animations) {
    const entry = {
      id: entryId(animation.key), kind: 'animation', name: animation.name,
      rig: animation.rig, duration: animation.duration, sourceFile: animation.file,
    }
    const groups = new Set([animation.pack, ...(animation.aliases ?? []).map((alias) => alias.pack)])
    for (const group of groups) groupEntry(motions, group || 'Other', entry)
  }
  const previewPose = seedPoses.find((pose) => pose.key === 'stand-relaxed')?.bones
  if (poseScope && !previewPose) throw new Error('Built-in skeleton preview pose is missing')
  for (const pose of [...seedPoses, ...seedPosesDpl, ...seedPosesQbx]) {
    const category = poseCategory(pose.key)
    const group = poseScope && pose.key.startsWith('qbx-hands-') ? hands : poses
    const side = pose.key.startsWith('qbx-hands-')
      ? pose.name.endsWith('· 左手') ? 'left' : 'right'
      : undefined
    const en = poseNameEn[`pg.poseName.${pose.key}`]
    const zh = poseNameZhCN[`pg.poseName.${pose.key}`]
    if (poseScope && (!en || !zh)) throw new Error(`Missing pose translation: ${pose.key}`)
    const nameI18n = poseScope ? {
      en: `${en}${side ? ` · ${side === 'left' ? 'Left Hand' : 'Right Hand'}` : ''}`,
      'zh-CN': `${zh}${side ? ` · ${side === 'left' ? '左手' : '右手'}` : ''}`,
    } : undefined
    groupEntry(group, poseScope && category === 'Basic' ? foundationCategory(pose.key) : category, {
      id: entryId(pose.key), kind: 'pose', name: nameI18n?.en ?? pose.name, rig,
      ...(nameI18n && { nameI18n }),
      ...(poseScope
        ? { poseGlb: { key: pose.key, bytes: encodePoseSkeletonGlb(pose.bones, previewPose) } }
        : { bones: pose.bones }),
      coordinateSystem: { version: 1, space: 'legacy-y-bot' },
      thumbnailFile: await thumbnailFor(pose.key),
    })
  }
  if (poseScope) {
    for (const [side, label] of [['Left', '左手'], ['Right', '右手']]) {
      const key = `foundation-relaxed-${side.toLowerCase()}`
      const bones = Object.fromEntries(Object.entries(previewPose).filter(([name]) =>
        new RegExp(`^mixamorig${side}Hand(?:Thumb|Index|Middle|Ring|Pinky)[123]$`).test(name)))
      if (Object.keys(bones).length !== 15) throw new Error(`Missing ${side} hand bones`)
      groupEntry(hands, poseScope === 'foundation' ? '基础手型' : 'Hands base', {
        id: entryId(key), kind: 'pose', name: `Relaxed · ${side} Hand`, rig,
        nameI18n: { en: `Relaxed · ${side} Hand`, 'zh-CN': `放松 · ${label}` },
        poseGlb: { key, bytes: encodePoseSkeletonGlb(bones, previewPose) },
        thumbnailFile: await thumbnailFor(key),
        coordinateSystem: { version: 1, space: 'legacy-y-bot' },
      })
    }
  }
  await mkdir(output)
  try {
    const packs = poseScope
      ? [
        await buildPack(output, 'dreamhorse-pose', 'DreamHorse Pose', 'pose', poses, version),
        await buildPack(output, 'dreamhorse-hand', 'DreamHorse Hand', 'pose', hands, version),
      ]
      : [
        await buildPack(output, 'mixamo', 'Mixamo 动作', 'animation', motions, version),
        await buildPack(output, 'general-poses', '通用姿势', 'pose', poses, version),
        await buildPack(output, 'studio-models', 'Studio Models', 'model', models, version),
      ]
    const catalog = { schemaVersion: 1, packs }
    await writeFile(join(output, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`, { flag: 'wx' })
    return catalog
  } catch (error) {
    await rm(output, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const flags = new Map()
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]]
    if (!['--out', '--version', '--poses', '--thumbnail-dir'].includes(flag) || !value || value.startsWith('--') || flags.has(flag)) break
    flags.set(flag, value)
  }
  if (!flags.has('--out') || flags.size * 2 !== args.length)
    throw new Error('Usage: node scripts/prepare-stage-asset-packs.mjs --out <new-directory> [--version x.y.z] [--poses foundation|all] [--thumbnail-dir path]')
  const catalog = await prepareStageAssetPacks(flags.get('--out'), flags.get('--version'), flags.get('--poses'), { thumbnailDirectory: flags.get('--thumbnail-dir') })
  for (const pack of catalog.packs) {
    console.log(`${pack.name}: ${pack.categories.length} categories, ${pack.categories.reduce((sum, category) => sum + category.count, 0)} entries`)
  }
}
