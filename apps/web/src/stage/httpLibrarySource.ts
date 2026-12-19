import type {
  LibraryEntry,
  RigAlias,
  WritableLibrarySource,
} from '@dreamerbird/workbench'
import type { StageBlobRef } from '@dreamloom/script-core'
import { localizedAssetName, type AssetNameTranslations } from './localizedAssetName.js'
import { stageFetch, stageFetchResponse } from './api.js'
import { stageBlobChunkedThreshold, uploadStageBlobChunked } from './stageBlobUpload.js'
import { builtinMannequins, legacyMannequins, legacyMannequinRig, mannequinBlobUrl, mannequinRig } from './builtinMannequins.js'

type LocalizedName = { name: string; nameI18n?: AssetNameTranslations }

function localizeName<T extends LocalizedName>(value: T): T {
  if (!value.nameI18n) return value
  return {
    ...value,
    get name() {
      return localizedAssetName(value.name, value.nameI18n, globalThis.document?.documentElement.lang || 'en')
    },
  }
}

function localizeEntry(entry: LibraryEntry): LibraryEntry {
  const localized = localizeName(entry)
  const pack = (entry as LibraryEntry & {
    pack?: LocalizedName & { id: string; version: string; category: LocalizedName & { id: string } }
  }).pack
  if (!pack?.category) return localized
  const localizedPack = localizeName(pack)
  return {
    ...entry,
    get name() { return localized.name },
    pack: {
      ...localizedPack,
      get name() { return localizedPack.name },
      category: localizeName(pack.category),
    },
  } as LibraryEntry
}

export type HttpLibrarySourceOptions = {
  baseUrl: string
  dramaId: string
  fetchFn?: typeof fetch
  includeBuiltinMannequins?: boolean
  projectOnly?: boolean
}

function entryBlobRefs(entry: LibraryEntry): StageBlobRef[] {
  const refs: StageBlobRef[] = []
  if ('blobId' in entry && typeof entry.blobId === 'string') {
    refs.push({ blobId: entry.blobId, role: entry.kind === 'animation' ? 'animation' : 'model' })
  }
  if ('thumbnailId' in entry && typeof entry.thumbnailId === 'string') {
    refs.push({ blobId: entry.thumbnailId, role: 'thumbnail' })
  }
  return refs
}

export function createHttpLibrarySource({
  baseUrl,
  dramaId,
  fetchFn = fetch,
  includeBuiltinMannequins = true,
  projectOnly = false,
}: HttpLibrarySourceOptions): WritableLibrarySource {
  const root = `${baseUrl}/api/dramas/${encodeURIComponent(dramaId)}/stage-library`
  const resolvableBuiltins = includeBuiltinMannequins ? [...builtinMannequins, ...legacyMannequins] : []
  return {
    id: `dreamloom:${dramaId}`,
    capabilities: { writable: true, permanentUrls: false },
    async listEntries(kind) {
      const query = new URLSearchParams()
      if (kind) query.set('kind', kind)
      if (projectOnly) query.set('scope', 'drama')
      const body = await stageFetch<{ entries: LibraryEntry[] }>(fetchFn, `${root}/entries${query.size ? `?${query}` : ''}`)
      return body.entries.map(localizeEntry)
    },
    async getEntry(id) {
      const builtin = resolvableBuiltins.find((entry) => entry.id === id)
      if (builtin) return builtin
      const response = await stageFetchResponse(fetchFn, `${root}/entries/${encodeURIComponent(id)}`)
      if (response.status === 404) {
        if (projectOnly || !id.startsWith('seed-pose-')) return undefined
        const { getBuiltinPose } = await import('@dreamerbird/workbench/poses')
        return getBuiltinPose(id)
      }
      const body = await stageFetch<{ entry: LibraryEntry }>(fetchFn, response)
      return localizeEntry(body.entry)
    },
    async putEntry(entry) {
      if (resolvableBuiltins.some((builtin) => builtin.id === entry.id)) throw new Error('Built-in models are read-only')
      await stageFetch(fetchFn, `${root}/entries/${encodeURIComponent(entry.id)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entry, blobRefs: entryBlobRefs(entry) }),
      })
    },
    async deleteEntry(id) {
      if (resolvableBuiltins.some((entry) => entry.id === id)) throw new Error('Built-in models are read-only')
      await stageFetch(fetchFn, `${root}/entries/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    async putBlob(data, opts) {
      if (data.size > stageBlobChunkedThreshold) {
        return uploadStageBlobChunked(root, fetchFn, data, opts)
      }
      const form = new FormData()
      form.set('file', data, 'stage-asset.bin')
      const response = await stageFetch<{ blobId: string }>(fetchFn, `${root}/blobs`, {
        method: 'POST',
        body: form,
        ...(opts?.signal ? { signal: opts.signal } : {}),
      })
      opts?.onProgress?.(1)
      return response.blobId
    },
    async deleteBlob(blobId) {
      if (resolvableBuiltins.some((entry) => entry.blobId === blobId)) throw new Error('Built-in models are read-only')
      await stageFetch(fetchFn, `${root}/blobs/${encodeURIComponent(blobId)}`, { method: 'DELETE' })
    },
    async listBlobIds() {
      const body = await stageFetch<{ blobIds: string[] }>(fetchFn, `${root}/blobs`)
      return body.blobIds
    },
    async getBlobUrl(blobId) {
      const builtin = resolvableBuiltins.length ? mannequinBlobUrl(blobId) : undefined
      if (builtin) return builtin
      return `${root}/blobs/${encodeURIComponent(blobId)}`
    },
    async getRigAliases() {
      const body = await stageFetch<{ aliases: RigAlias[] }>(fetchFn, `${root}/rig-aliases`)
      const aliases = [...body.aliases]
      if (resolvableBuiltins.length) {
        for (const alias of [{ rig: mannequinRig, name: 'Mixamo' }, { rig: legacyMannequinRig, name: 'UE5 Mannequin' }]) {
          if (!aliases.some((item) => item.rig === alias.rig)) aliases.push(alias)
        }
      }
      return aliases
    },
    async putRigAlias(alias) {
      await stageFetch(fetchFn, `${root}/rig-aliases/${encodeURIComponent(alias.rig)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(alias),
      })
    },
  }
}
