import type { FastifyInstance, InjectOptions } from 'fastify'
import type { Character, EntityRelation, Location, Prop, WorldSetting } from '@dreamloom/script-core'
import type { AgentLocale } from '../../i18n/locale.js'

export type ApiResult<T> = { ok: true; value: T } | { ok: false; status: number; message: string }

/**
 * The application-API port for agent tools. Tools consume ONLY this surface —
 * they never touch the database, so validation/serialization stay in one
 * place (the route layer) and tenant context (dramaId, later user
 * identity headers) travels through the API path.
 *
 * Today's adapter is `createInjectAgentApi`: in-process via fastify inject —
 * zero network overhead while app and agent run in one process. When the two
 * split into separate services (SaaS), an HTTP adapter against the same
 * routes replaces it behind this interface and the tool code stays unchanged.
 */
export interface AgentApi {
  listCharacters(): Promise<ApiResult<Character[]>>
  listLocations(): Promise<ApiResult<Location[]>>
  upsertCharacter(character: Character): Promise<ApiResult<null>>
  deleteCharacter(id: string): Promise<ApiResult<null>>
  upsertLocation(location: Location): Promise<ApiResult<null>>
  deleteLocation(id: string): Promise<ApiResult<null>>
  listCharacterRelations(): Promise<ApiResult<EntityRelation[]>>
  listLocationRelations(): Promise<ApiResult<EntityRelation[]>>
  upsertCharacterRelation(relation: EntityRelation): Promise<ApiResult<null>>
  deleteCharacterRelation(id: string): Promise<ApiResult<null>>
  upsertLocationRelation(relation: EntityRelation): Promise<ApiResult<null>>
  deleteLocationRelation(id: string): Promise<ApiResult<null>>
  listProps(): Promise<ApiResult<Prop[]>>
  upsertProp(prop: Prop): Promise<ApiResult<null>>
  deleteProp(id: string): Promise<ApiResult<null>>
  listWorldSettings(): Promise<ApiResult<WorldSetting[]>>
  upsertWorldSetting(setting: WorldSetting): Promise<ApiResult<null>>
  deleteWorldSetting(id: string): Promise<ApiResult<null>>
}

/** 工具返回给模型的统一错误文案(模型拿着它自我纠正)。 */
export function errText(r: { status: number; message: string }, locale: AgentLocale = 'zh-CN'): string {
  return locale !== 'zh-CN' ? `App API returned ${r.status}:${r.message}` : `应用 API 返回 ${r.status}:${r.message}`
}

function mapOk<T, U>(r: ApiResult<T>, f: (v: T) => U): ApiResult<U> {
  return r.ok ? { ok: true, value: f(r.value) } : r
}

/** In-process adapter: hits the real entity routes through app.inject(). */
export function createInjectAgentApi(
  app: FastifyInstance,
  dramaId: string,
  access?: { host?: string; localApiToken?: string },
): AgentApi {
  const base = `/api/dramas/${encodeURIComponent(dramaId)}`

  async function call<T>(method: 'GET' | 'PUT' | 'DELETE', path: string, payload?: unknown): Promise<ApiResult<T>> {
    const headers = {
      ...(access?.host !== undefined ? { host: access.host } : {}),
      ...(access?.localApiToken !== undefined ? { 'x-dreamloom-local-token': access.localApiToken } : {}),
    }
    const init: InjectOptions = {
      method,
      url: `${base}${path}`,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    }
    if (payload !== undefined) init.payload = payload as NonNullable<InjectOptions['payload']>
    const res = await app.inject(init)
    if (res.statusCode >= 400) {
      return { ok: false, status: res.statusCode, message: res.body }
    }
    // 204 has no body; JSON routes parse theirs.
    return { ok: true, value: (res.statusCode === 204 ? null : res.json()) as T }
  }

  return {
    listCharacters: async () =>
      mapOk(await call<{ characters: Character[] }>('GET', '/characters'), (v) => v.characters),
    listLocations: async () =>
      mapOk(await call<{ locations: Location[] }>('GET', '/locations'), (v) => v.locations),
    upsertCharacter: (character) =>
      call('PUT', `/characters/${encodeURIComponent(character.id)}`, character),
    deleteCharacter: (id) => call('DELETE', `/characters/${encodeURIComponent(id)}`),
    upsertLocation: (location) =>
      call('PUT', `/locations/${encodeURIComponent(location.id)}`, location),
    deleteLocation: (id) => call('DELETE', `/locations/${encodeURIComponent(id)}`),
    listCharacterRelations: async () =>
      mapOk(await call<{ relations: EntityRelation[] }>('GET', '/characters/relations'), (v) => v.relations),
    listLocationRelations: async () =>
      mapOk(await call<{ relations: EntityRelation[] }>('GET', '/locations/relations'), (v) => v.relations),
    upsertCharacterRelation: (relation) =>
      call('PUT', `/characters/relations/${encodeURIComponent(relation.id)}`, relation),
    deleteCharacterRelation: (id) =>
      call('DELETE', `/characters/relations/${encodeURIComponent(id)}`),
    upsertLocationRelation: (relation) =>
      call('PUT', `/locations/relations/${encodeURIComponent(relation.id)}`, relation),
    deleteLocationRelation: (id) =>
      call('DELETE', `/locations/relations/${encodeURIComponent(id)}`),
    listProps: async () =>
      mapOk(await call<{ props: Prop[] }>('GET', '/props'), (v) => v.props),
    upsertProp: (prop) =>
      call('PUT', `/props/${encodeURIComponent(prop.id)}`, prop),
    deleteProp: (id) => call('DELETE', `/props/${encodeURIComponent(id)}`),
    listWorldSettings: async () =>
      mapOk(await call<{ worldSettings: WorldSetting[] }>('GET', '/world-settings'), (v) => v.worldSettings),
    upsertWorldSetting: (setting) =>
      call('PUT', `/world-settings/${encodeURIComponent(setting.id)}`, setting),
    deleteWorldSetting: (id) =>
      call('DELETE', `/world-settings/${encodeURIComponent(id)}`),
  }
}
