import { targetProfileVersion } from './inspect'
import type { ImportItem } from './index'

export interface ArchiveInput {
  files: readonly { path: string; bytes: Uint8Array }[]
  entryPath: string
  item: ImportItem
  output: Uint8Array
  parameters: Readonly<Record<string, string | number | boolean>>
  target: Uint8Array
  reference?: Uint8Array
}

async function digest(data: Uint8Array<ArrayBuffer>) {
  const result = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(result), value => value.toString(16).padStart(2, '0')).join('')
}

export async function conversionArchive(input: ArchiveInput): Promise<Record<string, Uint8Array>> {
  const entries: Record<string, Uint8Array> = Object.create(null)
  const files = input.files.map(file => {
    if (!file.path || /[\\:\x00-\x1f]/u.test(file.path) || file.path.split('/').some(part => !part || part === '..' || part === '.')) {
      throw new Error('来源附件路径无效')
    }
    const path = 'source/' + file.path
    if (entries[path]) throw new Error('来源附件路径重复')
    const bytes = new Uint8Array(file.bytes)
    entries[path] = bytes
    return { path, bytes }
  })
  const entry = 'source/' + input.entryPath
  if (!entries[entry]) throw new Error('来源附件缺少入口文件')
  const output = new Uint8Array(input.output)
  const target = new Uint8Array(input.target)
  const reference = input.reference && new Uint8Array(input.reference)
  const manifest = {
    version: 1, converter: 'skeleton-retarget/0.1.0', targetProfileVersion,
    item: { id: input.item.id, kind: input.item.kind, name: input.item.name },
    warnings: [...input.item.warnings], parameters: { ...input.parameters },
    targetSha256: await digest(target),
    ...(reference && { referenceSha256: await digest(reference) }),
    source: { entry, files: await Promise.all(files.map(async file => ({
      path: file.path, sha256: await digest(file.bytes), byteLength: file.bytes.length,
    }))) },
    result: { path: 'result.glb', sha256: await digest(output) },
  }
  entries['result.glb'] = output
  entries['manifest.json'] = new TextEncoder().encode(JSON.stringify(manifest, null, 2))
  return entries
}
