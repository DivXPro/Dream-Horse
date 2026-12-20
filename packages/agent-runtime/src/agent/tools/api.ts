import { createHttpDramaStore } from '@dreamloom/script-core'
import type { CharacterLookImageCommand, EntityImageJobCommand, ReplaceEntityImageCommand } from '@dreamloom/script-core'
import type { CameraProductionDestination, CameraProductionExport, CameraProductionReceipt, Character, DramaMedium, DramaStore, EntityRelation, Set, Prop, StageCatalogChange, StageSceneSummary, WorldbuildingSetting } from '@dreamloom/script-core'
import type { InteractivePluginRef, InteractiveTemplate } from '@dreamloom/script-core'
import type { AgentLocale } from '../../i18n/locale.js'
import { attachmentPath } from '../attachments/references.js'

type ApiError = { ok: false; status: number; message: string; code?: string }
export type ApiResult<T> = { ok: true; value: T } | ApiError

type ProviderCatalog<Capabilities = object> = {
  providers: { id: string; capabilities: Capabilities; models?: { id: string; capabilities: Capabilities }[] }[]
  defaultProvider: string | null
}
type ImageProviderCatalog = ProviderCatalog<{ maxReferences?: number }> & {
  modelDefaults?: { generation?: { provider: string; model: string } }
}

type Preference = { key: string; value: unknown }
type AttachmentMetadata = { id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt: number }
type AttachmentContent = { originalName: string; mimeType: string; data: Buffer }
export type AssetContent = { mimeType: string; data: Buffer }
type InteractionComponentRef = Pick<InteractivePluginRef, 'id' | 'version'>
type InteractionGuideResult =
  | { components: (InteractionComponentRef & { name: string; templates: InteractiveTemplate[]; hasGuide: boolean })[] }
  | { component: InteractionComponentRef & {
    authoring: (Record<string, unknown> & { maxDrawOutcomes?: number }) | null
    guide: string | null
  } }
type GenerationJob = {
  id: string
  status: string
  assetIds: string[] | null
  error: { code: string; message: string } | null
}

export type EpisodeOutline = {
  episodeId: string
  synopsis: string
  durationMinutes: number | null
  createdAt: number
  updatedAt: number
}

/**
 * The port for existing application routes. The route layer owns validation
 * and authorization; the adapter carries the current drama and principal.
 */
export interface AgentApi {
  scriptStore: Pick<DramaStore, 'readSnapshot' | 'readUpdates' | 'appendUpdates'>
  getDramaMedium(): Promise<ApiResult<DramaMedium>>
  listEpisodeOutlines(): Promise<ApiResult<EpisodeOutline[]>>
  saveEpisodeOutline(episodeId: string, input: { synopsis: string; durationMinutes: number | null }): Promise<ApiResult<null>>
  deleteEpisodeOutline(episodeId: string): Promise<ApiResult<null>>
  postScriptHistory(batches: unknown[]): Promise<ApiResult<null>>
  listStageScenes(): Promise<ApiResult<StageSceneSummary[]>>
  createStageScene(name: string, signal?: AbortSignal): Promise<ApiResult<StageSceneSummary>>
  changeStageScene(sceneId: string, change: StageCatalogChange, signal?: AbortSignal): Promise<ApiResult<{ scene: StageSceneSummary } | null>>
  duplicateStageScene(sourceSceneId: string, name: string, signal?: AbortSignal): Promise<ApiResult<StageSceneSummary>>
  saveProductionExport(target: CameraProductionDestination, output: CameraProductionExport, signal: AbortSignal): Promise<ApiResult<CameraProductionReceipt>>
  listCharacters(): Promise<ApiResult<Character[]>>
  listSets(): Promise<ApiResult<Set[]>>
  upsertCharacter(character: Character): Promise<ApiResult<null>>
  deleteCharacter(id: string): Promise<ApiResult<null>>
  upsertSet(set: Set): Promise<ApiResult<null>>
  deleteSet(id: string): Promise<ApiResult<null>>
  listCharacterRelations(): Promise<ApiResult<EntityRelation[]>>
  listSetRelations(): Promise<ApiResult<EntityRelation[]>>
  upsertCharacterRelation(relation: EntityRelation): Promise<ApiResult<null>>
  deleteCharacterRelation(id: string): Promise<ApiResult<null>>
  upsertSetRelation(relation: EntityRelation): Promise<ApiResult<null>>
  deleteSetRelation(id: string): Promise<ApiResult<null>>
  listProps(): Promise<ApiResult<Prop[]>>
  upsertProp(prop: Prop): Promise<ApiResult<null>>
  deleteProp(id: string): Promise<ApiResult<null>>
  listWorldbuildingSettings(): Promise<ApiResult<WorldbuildingSetting[]>>
  upsertWorldbuildingSetting(setting: WorldbuildingSetting): Promise<ApiResult<null>>
  deleteWorldbuildingSetting(id: string): Promise<ApiResult<null>>
  listPreferences(prefix?: string): Promise<ApiResult<Preference[]>>
  setPreference(key: string, value: unknown): Promise<ApiResult<null>>
  listImageProviders(): Promise<ApiResult<ImageProviderCatalog>>
  listVideoProviders(): Promise<ApiResult<ProviderCatalog>>
  createImageJob(body: Record<string, unknown>, attachmentSessionId?: string): Promise<ApiResult<GenerationJob>>
  createCharacterLookJob(command: CharacterLookImageCommand): Promise<ApiResult<GenerationJob>>
  createEntityImageJob(command: EntityImageJobCommand): Promise<ApiResult<GenerationJob>>
  replaceEntityImage(command: ReplaceEntityImageCommand): Promise<ApiResult<ReplaceEntityImageCommand>>
  createVideoJob(body: Record<string, unknown>): Promise<ApiResult<GenerationJob>>
  getImageJob(id: string, signal?: AbortSignal): Promise<ApiResult<GenerationJob>>
  getVideoJob(id: string): Promise<ApiResult<GenerationJob>>
  listAttachments(sessionId: string): Promise<ApiResult<AttachmentMetadata[]>>
  readAttachmentContent(sessionId: string, id: string, signal?: AbortSignal): Promise<ApiResult<AttachmentContent>>
  readAssetContent(id: string, signal?: AbortSignal): Promise<ApiResult<AssetContent>>
  readInteractionComponentGuide(
    ref?: InteractionComponentRef, options?: { metadataOnly?: boolean; signal?: AbortSignal | undefined },
  ): Promise<ApiResult<InteractionGuideResult>>
}

/** 工具返回给模型的统一错误文案(模型拿着它自我纠正)。 */
export function errText(r: { status: number; message: string }, locale: AgentLocale = 'zh-CN'): string {
  return locale !== 'zh-CN' ? `App API returned ${r.status}:${r.message}` : `应用 API 返回 ${r.status}:${r.message}`
}

function mapOk<T, U>(r: ApiResult<T>, f: (v: T) => U): ApiResult<U> {
  return r.ok ? { ok: true, value: f(r.value) } : r
}

export function apiValue<T>(result: ApiResult<T>, locale: AgentLocale): T {
  if (!result.ok) throw new Error(errText(result, locale))
  return result.value
}

/** Invoke the same business routes through a host-supplied, authorized transport. */
export function createAgentApi(dramaId: string, fetchRoute: (path: string, init?: RequestInit) => Promise<Response>): AgentApi {
  const base = `/api/dramas/${encodeURIComponent(dramaId)}`
  const scriptStore = createHttpDramaStore('/api', dramaId, (input, init) => fetchRoute(String(input), init))

  function checkDrama(id: string) {
    if (id !== dramaId) throw new Error('AgentApi script store is bound to the current drama')
  }

  async function failure(response: Response): Promise<ApiError> {
    const message = await response.text()
    const error: ApiError = { ok: false, status: response.status, message }
    try {
      const code = (JSON.parse(message) as { error?: { code?: unknown } } | null)?.error?.code
      if (typeof code === 'string') error.code = code
    } catch {
      return error
    }
    return error
  }

  async function call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown, signal?: AbortSignal,
  ): Promise<ApiResult<T>> {
    const response = await fetchRoute(`${base}${path}`, {
      method,
      ...(payload === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }),
      ...(signal ? { signal } : {}),
    })
    if (!response.ok) return failure(response)
    return { ok: true, value: (response.status === 204 ? null : await response.json()) as T }
  }

  return {
    scriptStore: {
      async readSnapshot(id) {
        checkDrama(id)
        return scriptStore.readSnapshot(id)
      },
      async readUpdates(id, since) {
        checkDrama(id)
        return scriptStore.readUpdates(id, since)
      },
      async appendUpdates(id, updates) {
        checkDrama(id)
        return scriptStore.appendUpdates(id, updates)
      },
    },
    getDramaMedium: async () => mapOk(await call<{ medium: DramaMedium }>('GET', ''), ({ medium }) => medium),
    listEpisodeOutlines: async () =>
      mapOk(await call<{ outlines: EpisodeOutline[] }>('GET', '/episode-outlines'), (value) => value.outlines),
    saveEpisodeOutline: (episodeId, input) =>
      call('PUT', `/episode-outlines/${encodeURIComponent(episodeId)}`, input),
    deleteEpisodeOutline: (episodeId) =>
      call('DELETE', `/episode-outlines/${encodeURIComponent(episodeId)}`),
    postScriptHistory: (batches) => call('POST', '/history/batches', { batches }),
    listStageScenes: async () => mapOk(await call<{ scenes: StageSceneSummary[] }>('GET', '/scenes3d'), (v) => v.scenes),
    createStageScene: async (name, signal) => mapOk(
      await call<{ scene: StageSceneSummary }>('POST', '/scenes3d', { name, protocol: 4 }, signal),
      ({ scene }) => scene,
    ),
    changeStageScene: (sceneId, change, signal) =>
      call('POST', `/scenes3d/${encodeURIComponent(sceneId)}/catalog`, change, signal),
    duplicateStageScene: async (sourceSceneId, name, signal) => mapOk(
      await call<{ scene: StageSceneSummary }>('POST', `/scenes3d/${encodeURIComponent(sourceSceneId)}/duplicate`, { name, inheritProtocol: true }, signal),
      ({ scene }) => scene,
    ),
    async saveProductionExport(target, { kind, data, mimeType, fileName }, signal) {
      const form = new FormData()
      form.append('file', new Blob([data], { type: mimeType.split(';', 1)[0] ?? '' }), fileName)
      const query = new URLSearchParams({ ...target, kind })
      const response = await fetchRoute(`${base}/agent/camera-exports?${query}`, { method: 'POST', body: form, signal })
      return response.ok ? { ok: true, value: await response.json() as CameraProductionReceipt } : failure(response)
    },
    listCharacters: async () =>
      mapOk(await call<{ characters: Character[] }>('GET', '/characters'), (v) => v.characters),
    listSets: async () =>
      mapOk(await call<{ sets: Set[] }>('GET', '/sets'), (v) => v.sets),
    upsertCharacter: (character) =>
      call('PUT', `/characters/${encodeURIComponent(character.id)}`, character),
    deleteCharacter: (id) => call('DELETE', `/characters/${encodeURIComponent(id)}`),
    upsertSet: (set) =>
      call('PUT', `/sets/${encodeURIComponent(set.id)}`, set),
    deleteSet: (id) => call('DELETE', `/sets/${encodeURIComponent(id)}`),
    listCharacterRelations: async () =>
      mapOk(await call<{ relations: EntityRelation[] }>('GET', '/characters/relations'), (v) => v.relations),
    listSetRelations: async () =>
      mapOk(await call<{ relations: EntityRelation[] }>('GET', '/sets/relations'), (v) => v.relations),
    upsertCharacterRelation: (relation) =>
      call('PUT', `/characters/relations/${encodeURIComponent(relation.id)}`, relation),
    deleteCharacterRelation: (id) =>
      call('DELETE', `/characters/relations/${encodeURIComponent(id)}`),
    upsertSetRelation: (relation) =>
      call('PUT', `/sets/relations/${encodeURIComponent(relation.id)}`, relation),
    deleteSetRelation: (id) =>
      call('DELETE', `/sets/relations/${encodeURIComponent(id)}`),
    listProps: async () =>
      mapOk(await call<{ props: Prop[] }>('GET', '/props'), (v) => v.props),
    upsertProp: (prop) =>
      call('PUT', `/props/${encodeURIComponent(prop.id)}`, prop),
    deleteProp: (id) => call('DELETE', `/props/${encodeURIComponent(id)}`),
    listWorldbuildingSettings: async () =>
      mapOk(await call<{ worldbuildingSettings: WorldbuildingSetting[] }>('GET', '/worldbuilding-settings'), (v) => v.worldbuildingSettings),
    upsertWorldbuildingSetting: (setting) =>
      call('PUT', `/worldbuilding-settings/${encodeURIComponent(setting.id)}`, setting),
    deleteWorldbuildingSetting: (id) =>
      call('DELETE', `/worldbuilding-settings/${encodeURIComponent(id)}`),
    listPreferences: async (prefix) =>
      mapOk(await call<{ preferences: Preference[] }>(
        'GET', prefix === undefined ? '/preferences' : `/preferences?${new URLSearchParams({ prefix })}`,
      ), (value) => value.preferences),
    setPreference: (key, value) =>
      call('PUT', `/preferences/${encodeURIComponent(key)}`, { value }),
    listImageProviders: () => call('GET', '/image-gen/providers'),
    listVideoProviders: () => call('GET', '/video-gen/providers'),
    createImageJob: async (body, attachmentSessionId) => {
      const path = attachmentSessionId
        ? `/agent/sessions/${encodeURIComponent(attachmentSessionId)}/storyboard-image-jobs`
        : '/image-gen/jobs'
      return mapOk(await call<{ job: GenerationJob }>('POST', path, body), (value) => value.job)
    },
    createCharacterLookJob: async (command) =>
      mapOk(await call<{ job: GenerationJob }>('POST', '/image-gen/character-look-jobs', command), (value) => value.job),
    createEntityImageJob: async (command) =>
      mapOk(await call<{ job: GenerationJob }>('POST', '/image-gen/entity-image-jobs', command), (value) => value.job),
    replaceEntityImage: (command) => call('PUT', '/image-gen/entity-image', command),
    createVideoJob: async (body) =>
      mapOk(await call<{ job: GenerationJob }>('POST', '/video-gen/jobs', body), (value) => value.job),
    getImageJob: async (id, signal) =>
      mapOk(await call<{ job: GenerationJob }>('GET', `/image-gen/jobs/${encodeURIComponent(id)}`, undefined, signal), (value) => value.job),
    getVideoJob: async (id) =>
      mapOk(await call<{ job: GenerationJob }>('GET', `/video-gen/jobs/${encodeURIComponent(id)}`), (value) => value.job),
    listAttachments: async (sessionId) =>
      mapOk(await call<{ attachments: AttachmentMetadata[] }>(
        'GET', `/agent/sessions/${encodeURIComponent(sessionId)}/attachments`,
      ), (value) => value.attachments),
    readAttachmentContent: async (sessionId, id, signal) => {
      const response = await fetchRoute(attachmentPath({ dramaId, sessionId }, id), {
        method: 'GET',
        ...(signal ? { signal } : {}),
      })
      if (!response.ok) return failure(response)
      const disposition = response.headers.get('content-disposition')
      const filename = disposition ? /filename\*=UTF-8''([^;]*)/i.exec(disposition)?.[1] : undefined
      const mimeType = response.headers.get('content-type')
      return {
        ok: true,
        value: {
          originalName: filename ? decodeURIComponent(filename) : '',
          mimeType: mimeType?.split(';', 1)[0] ?? 'application/octet-stream',
          data: Buffer.from(await response.arrayBuffer()),
        },
      }
    },
    readAssetContent: async (id, signal) => {
      const response = await fetchRoute(`${base}/agent/assets/${encodeURIComponent(id)}`, {
        method: 'GET',
        ...(signal ? { signal } : {}),
      })
      if (!response.ok) return failure(response)
      return {
        ok: true,
        value: {
          mimeType: response.headers.get('content-type')?.split(';', 1)[0] ?? 'application/octet-stream',
          data: Buffer.from(await response.arrayBuffer()),
        },
      }
    },
    readInteractionComponentGuide: async (ref, options) => {
      const query = ref && new URLSearchParams({ id: ref.id, version: ref.version })
      if (options?.metadataOnly) query?.set('metadataOnly', '1')
      const response = await fetchRoute(`${base}/agent/interaction-component-guide${query ? `?${query}` : ''}`, {
        method: 'GET',
        ...(options?.signal && { signal: options.signal }),
      })
      return response.ok ? { ok: true, value: await response.json() as InteractionGuideResult } : failure(response)
    },
  }
}

/** The host's fetch authenticates the request as the delegated caller. */
export function createHttpAgentApi(dramaId: string, appOrigin: URL, authorizedFetch: typeof fetch): AgentApi {
  const origin = appOrigin.origin
  return createAgentApi(dramaId, (path, init) => {
    const url = new URL(path, origin)
    if (url.origin !== origin || `${url.pathname}${url.search}` !== path) {
      throw new Error('Invalid application route')
    }
    return authorizedFetch(url, { ...init, redirect: 'error' })
  })
}
