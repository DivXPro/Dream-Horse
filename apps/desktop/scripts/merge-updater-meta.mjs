// 合并各平台 job 上传的 electron-updater 元数据(latest-*.yml)。
//
// 背景(Critical 修复):electron-builder 在 mac 上产出的文件名固定为
// latest-mac.yml——arch 前缀只存在于 Linux(app-builder-lib
// getUpdateInfoFileName 已核实)。每个 mac CI job 是独立单 arch 构建,各自
// 的 latest-mac.yml 只引用自己的 zip;若按同名文件直接合并,后写覆盖先写,
// 另一个 arch 的客户端会被提供错误架构的安装包。因此 release job 把每个
// slug 的 updater-meta artifact 下载到独立子目录,由本脚本把同名的
// latest-*.yml 合并成一份(files[] 并入全部平台的 zip/dmg 条目)再发布。
//
// 用法:
//   node scripts/merge-updater-meta.mjs <metaRoot> <outDir> [--require-archs a,b]
//
//   <metaRoot>  按 slug 分目录存放的 updater-meta 根目录,递归收集
//               其下所有 latest-*.yml(每个 slug 子目录一份)。
//   <outDir>    合并产物输出目录(与安装包同目录,直接挂 Release)。
//   --require-archs  对「多来源合并的 mac 元数据」强制断言 files[] 中
//               同时存在每个 arch 的 zip 条目(如 arm64,x64);不满足时
//               非零退出,阻断发布。
//
// 合并规则:version 必须一致(否则报错);files[] 按 url 去重后全量并入;
// releaseDate 取各来源中最新的一份;top-level path/sha512 指向并入后的
// 第一个 zip 条目(electron-updater >= 2.15 只消费 files[],path/sha512
// 仅是 1.x 兼容字段,见 app-builder-lib createUpdateInfo)。

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse, stringify } from 'yaml'

/** @param {unknown} value */
function fail(value) {
  console.error(`[merge-updater-meta] ${String(value)}`)
  process.exitCode = 1
}

/** 递归收集 root 下所有 latest-*.yml。 */
function collectUpdateInfoFiles(root) {
  /** @type {string[]} */
  const out = []
  for (const entry of readdirSync(root)) {
    const full = join(root, entry)
    if (statSync(full).isDirectory()) {
      out.push(...collectUpdateInfoFiles(full))
    } else if (/^latest(-.*)?\.ya?ml$/.test(entry)) {
      out.push(full)
    }
  }
  return out.sort()
}

/**
 * 合并同一文件名(如 latest-mac.yml)的多个 yml 来源。
 * @param {string} name 输出文件名
 * @param {string[]} sources 各 slug 目录中的同名 yml 路径
 * @param {string[]} requiredArchs 多来源合并时必须覆盖的 arch 列表
 * @returns {{ merged: object, files: Array<{ url: string }> }}
 */
export function mergeUpdateInfoSources(name, sources, requiredArchs) {
  const parsed = sources.map((file) => {
    const doc = parse(readFileSync(file, 'utf8'))
    if (doc == null || typeof doc !== 'object' || !Array.isArray(doc.files)) {
      throw new Error(`${file}: 不是合法的 updater 元数据(缺少 files[])`)
    }
    return doc
  })

  const version = parsed[0].version
  for (const doc of parsed) {
    if (doc.version !== version) {
      throw new Error(
        `${name}: version 不一致(${String(doc.version)} !== ${String(version)})——各平台必须构建同一 tag`,
      )
    }
  }

  /** @type {Map<string, object>} */
  const filesByUrl = new Map()
  for (const doc of parsed) {
    for (const file of doc.files) {
      if (file == null || typeof file.url !== 'string') {
        throw new Error(`${name}: files[] 条目缺少 url`)
      }
      filesByUrl.set(file.url, file)
    }
  }
  const files = [...filesByUrl.values()]

  // arch 断言只针对 mac 元数据:Windows latest.yml 天然单 arch。
  if (requiredArchs.length > 0 && /-mac\.ya?ml$/.test(name)) {
    for (const arch of requiredArchs) {
      const zip = files.find(
        (f) => f.url.endsWith('.zip') && new RegExp(`-${arch}[.-]`).test(f.url),
      )
      if (!zip) {
        throw new Error(`${name}: 合并结果缺少 ${arch} 的 zip 条目(发现:${files.map((f) => f.url).join(', ')})`)
      }
    }
  }

  // zip 优先与 electron-builder 的排序约定一致(zip first,path/sha512 指向它)。
  files.sort((a, b) => Number(b.url.endsWith('.zip')) - Number(a.url.endsWith('.zip')))
  const firstZip = files.find((f) => f.url.endsWith('.zip')) ?? files[0]

  const releaseDate = parsed
    .map((doc) => (typeof doc.releaseDate === 'string' ? doc.releaseDate : ''))
    .filter(Boolean)
    .sort()
    .at(-1)

  const merged = {
    ...parsed[0],
    version,
    files,
    releaseDate: releaseDate ?? parsed[0].releaseDate,
    // 1.x 兼容字段,随第一个 zip 条目走。
    path: firstZip.url,
    sha512: firstZip.sha512,
  }
  return { merged, files }
}

function main() {
  const args = process.argv.slice(2)
  const metaRoot = args[0]
  const outDir = args[1]
  if (!metaRoot || !outDir) {
    fail('用法: node scripts/merge-updater-meta.mjs <metaRoot> <outDir> [--require-archs a,b]')
    return
  }
  const archIdx = args.indexOf('--require-archs')
  const requiredArchs =
    archIdx >= 0 && args[archIdx + 1] ? args[archIdx + 1].split(',').filter(Boolean) : []

  const sources = collectUpdateInfoFiles(resolve(metaRoot))
  if (sources.length === 0) {
    fail(`未在 ${metaRoot} 下找到任何 latest-*.yml`)
    return
  }

  /** @type {Map<string, string[]>} */
  const byName = new Map()
  for (const file of sources) {
    const name = basename(file)
    byName.set(name, [...(byName.get(name) ?? []), file])
  }

  for (const [name, group] of byName) {
    const { merged, files } = mergeUpdateInfoSources(name, group, requiredArchs)
    const outFile = join(resolve(outDir), name)
    writeFileSync(outFile, stringify(merged), 'utf8')
    console.log(
      `[merge-updater-meta] ${name}: 合并 ${group.length} 个来源 → ${outFile};files[] =`,
      files.map((f) => f.url).join(', '),
    )
  }
}

const invokedDirectly =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  try {
    main()
  } catch (err) {
    fail(err instanceof Error ? (err.stack ?? err.message) : err)
  }
}
