import { LibraryError } from '@dreamerbird/workbench/library-source'
import type { LibraryErrorCode } from '@dreamerbird/workbench/library-source'
import type {
  StageLibraryEntry,
  StageSceneDocument,
  StageSceneSummary,
} from '@dreamloom/script-core'

export { LibraryError } from '@dreamerbird/workbench/library-source'

export type StageApiOptions = {
  baseUrl: string
  dramaId: string
  fetchFn?: typeof fetch
}

export type StageErrorCause = {
  status: number
  code?: string
  message?: string
  [key: string]: unknown
}

function errorCode(status: number): LibraryErrorCode {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not-found'
  if (status === 409) return 'conflict'
  if (status === 413) return 'quota'
  return 'unknown'
}

async function responseError(response: Response): Promise<LibraryError> {
  let cause: StageErrorCause = { status: response.status }
  try {
    const body = await response.json() as { error?: { code?: string; message?: string } }
    if (body.error) cause = { ...body.error, status: response.status }
  } catch {}
  return new LibraryError(
    errorCode(response.status),
    cause.message ?? `Stage request failed with status ${response.status}`,
    cause,
  )
}

export async function stageFetchResponse(
  fetchFn: typeof fetch,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetchFn(input, init)
  } catch (cause) {
    throw new LibraryError('network', 'Stage request failed', cause)
  }
}

export async function stageFetch<T>(
  fetchFn: typeof fetch,
  input: RequestInfo | URL | Response,
  init?: RequestInit,
): Promise<T> {
  const response = input instanceof Response
    ? input
    : await stageFetchResponse(fetchFn, input, init)
  if (!response.ok) throw await responseError(response)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function sceneRoot(options: StageApiOptions): string {
  return `${options.baseUrl}/api/dramas/${encodeURIComponent(options.dramaId)}/scenes3d`
}

export function stageSceneUrl(options: StageApiOptions, sceneId: string): string {
  return `${sceneRoot(options)}/${encodeURIComponent(sceneId)}`
}

export async function listStageScenes(options: StageApiOptions): Promise<StageSceneSummary[]> {
  const body = await stageFetch<{ scenes: StageSceneSummary[] }>(
    options.fetchFn ?? fetch,
    sceneRoot(options),
  )
  return body.scenes
}

export async function createStageScene(
  options: StageApiOptions & { protocol?: 3 | 4 },
  name: string,
): Promise<StageSceneDocument> {
  const body = await stageFetch<{ scene: StageSceneDocument }>(
    options.fetchFn ?? fetch,
    sceneRoot(options),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, protocol: options.protocol }),
    },
  )
  return body.scene
}

export async function getStageScene(
  options: StageApiOptions,
  sceneId: string,
): Promise<StageSceneDocument> {
  const body = await stageFetch<{ scene: StageSceneDocument }>(
    options.fetchFn ?? fetch,
    stageSceneUrl(options, sceneId),
  )
  return body.scene
}

export async function duplicateStageScene(
  options: StageApiOptions,
  sceneId: string,
  name: string,
): Promise<StageSceneDocument> {
  const body = await stageFetch<{ scene: StageSceneDocument }>(
    options.fetchFn ?? fetch,
    `${stageSceneUrl(options, sceneId)}/duplicate`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, inheritProtocol: true }),
    },
  )
  return body.scene
}

export async function getStageSceneMetadata(
  options: StageApiOptions,
  sceneId: string,
): Promise<StageSceneSummary> {
  const body = await stageFetch<{ scene: StageSceneSummary }>(
    options.fetchFn ?? fetch,
    `${options.baseUrl}/api/scenes3d/${encodeURIComponent(sceneId)}`,
  )
  return body.scene
}

export async function updateStageScene(
  options: StageApiOptions,
  sceneId: string,
  update: { name: string; state: unknown; expectedRevision: number },
): Promise<StageSceneDocument> {
  const body = await stageFetch<{ scene: StageSceneDocument }>(
    options.fetchFn ?? fetch,
    stageSceneUrl(options, sceneId),
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(update),
    },
  )
  return body.scene
}

export async function deleteStageScene(
  options: StageApiOptions,
  sceneId: string,
): Promise<void> {
  await stageFetch<void>(
    options.fetchFn ?? fetch,
    stageSceneUrl(options, sceneId),
    { method: 'DELETE' },
  )
}

export async function publishStageScene(
  options: StageApiOptions,
  sceneId: string,
): Promise<StageSceneDocument> {
  const body = await stageFetch<{ scene: StageSceneDocument }>(
    options.fetchFn ?? fetch,
    `${sceneRoot(options)}/${encodeURIComponent(sceneId)}/publish`,
    { method: 'POST' },
  )
  return body.scene
}

export async function importStageScene(
  options: StageApiOptions,
  sourceSceneId: string,
): Promise<StageSceneDocument> {
  const body = await stageFetch<{ scene: StageSceneDocument }>(
    options.fetchFn ?? fetch,
    `${sceneRoot(options)}/import`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceSceneId, protocol: 4 }),
    },
  )
  return body.scene
}

function libraryRoot(options: StageApiOptions): string {
  return `${options.baseUrl}/api/dramas/${encodeURIComponent(options.dramaId)}/stage-library`
}

export async function publishStageLibraryEntry(
  options: StageApiOptions,
  entryId: string,
): Promise<StageLibraryEntry> {
  const body = await stageFetch<{ entry: StageLibraryEntry }>(
    options.fetchFn ?? fetch,
    `${libraryRoot(options)}/entries/${encodeURIComponent(entryId)}/publish`,
    { method: 'POST' },
  )
  return body.entry
}

export async function importStageLibraryEntry(
  options: StageApiOptions,
  sourceEntryId: string,
): Promise<StageLibraryEntry> {
  const body = await stageFetch<{ entry: StageLibraryEntry }>(
    options.fetchFn ?? fetch,
    `${libraryRoot(options)}/import`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceEntryId }),
    },
  )
  return body.entry
}
