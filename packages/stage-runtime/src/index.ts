import {
  createLocalEditClient,
  createSharedClient,
  createSharedEditBus,
  createAgentEditApi,
  createDelegatedAgentApi,
  geometryId,
  maxTransactionChunkBytes,
  maxTransactionChunkEdits,
  maxTransactionChunks,
  sharedHttp,
  sharedCapabilities,
  sharedTargets,
  scanAssetHealth,
  upgradeSharedScene,
  type SharedClient,
  type SharedDomainContext,
  type SharedTransport,
  type SharedResult,
  type SharedEdit,
  type SharedRequest,
  type AssetIssue,
} from '@dreamerbird/workbench/collaboration'

export type {SharedClient, SharedDomainContext, SharedTransport, SharedResult, AssetIssue}

function fields(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// New, never-saved DreamLoom scenes are stored as SQL null. Only that sentinel
// may create a blank scene. Never replace an invalid existing document.
function normalizeHostScene(state: unknown): unknown {
  if (state === null) return {
    definitionVersion: '0.4.0', revisionHistory: [],
    sheetsById: {Scene: {
      staticOverrides: {byObject: {Placements: {list: '[]'}}},
      sequence: {type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {}},
    }},
  }
  if (!fields(state) || !fields(state.sheetsById)) return state
  const scene = state.sheetsById.Scene
  if (!fields(scene) || !fields(scene.staticOverrides)) return state
  const objects = scene.staticOverrides.byObject
  if (!fields(objects)) return state
  const registry = objects['DreamLoom/Object Names'] ?? objects['DreamLoom / Object Names']
  if (!fields(registry) || typeof registry.names !== 'string') return state
  const names: unknown = JSON.parse(registry.names)
  if (!fields(names) || Object.values(names).some(name => typeof name !== 'string')) throw new Error('Invalid object names')
  const row = objects['Workbench / Outline'] ?? {}
  if (!fields(row)) throw new Error('Invalid outline')
  const outline: unknown = typeof row.data === 'string' ? JSON.parse(row.data) : {names: {}, collections: []}
  if (!fields(outline) || !fields(outline.names)) throw new Error('Invalid outline names')
  const data = JSON.stringify({...outline, names: {...names, ...outline.names}})
  const byObject = {...objects, 'Workbench / Outline': {...row, data}}
  return {...state, sheetsById: {...state.sheetsById, Scene: {
    ...scene, staticOverrides: {...scene.staticOverrides, byObject},
  }}}
}

/** Refuse activation until every referenced asset can be resolved and the scene validates. */
export class StageMigrationError extends Error {
  constructor(readonly issues: AssetIssue[]) {
    super('Scene contains unresolved or invalid assets')
    this.name = 'StageMigrationError'
  }
}

export function prepareStageMigration(state: unknown, context?: SharedDomainContext): unknown {
  state = normalizeHostScene(state)
  const issues = scanAssetHealth(state, context)
  if (issues.length) throw new StageMigrationError(issues)
  const upgraded = upgradeSharedScene(state, context)
  const remaining = scanAssetHealth(upgraded, context)
  if (remaining.length) throw new StageMigrationError(remaining)
  return upgraded
}

/** Preserve the SDK's typed protocol and its binary import handling. */
export function createStageTransport(
  send: SharedTransport['send'],
  subscribe?: NonNullable<SharedTransport['subscribe']>,
): SharedTransport {
  return subscribe ? {send, subscribe} : {send}
}

export function createRemoteStageTransport(options: {
  url: string
  token: string
  sessionId: string
  timeoutMs?: number
}): SharedTransport {
  // The host exposes polling and a separate event endpoint, not the SDK WebSocket.
  const transport = sharedHttp(options.url, options.token, options.sessionId, options.timeoutMs)
  const writeTransport = options.timeoutMs === undefined
    ? sharedHttp(options.url, options.token, options.sessionId, 30_000)
    : transport
  const sceneUrl = options.url.endsWith('/protocol')
    ? options.url.slice(0, -'/protocol'.length)
    : options.url
  const staging = {
    sceneUrl,
    token: options.token,
    sessionId: options.sessionId,
    timeoutMs: options.timeoutMs ?? 10_000,
  }
  return {
    async send(request, signal) {
      const protocol = request.kind === 'acquire' || request.kind === 'commit' ? writeTransport : transport
      const edits = requestEdits(request)
      if (
        !edits?.length ||
        edits.some((edit) => edit.upload !== undefined) ||
        directEdits(edits)
      )
        return protocol.send(request, signal)
      let previewStageId: string | undefined
      try {
        const staged = await stageEdits(staging, request, edits, signal)
        if (request.kind === 'preflight') previewStageId = staged.staged
        return await protocol.send(staged, signal)
      } catch (error) {
        if (error instanceof StageHttpError) {
          if (error.status === 401 || error.status === 403)
            return { ok: false, code: 'DENIED', message: 'Check membership or delegation' }
          if (error.status === 423 || error.status === 429)
            return { ok: false, code: 'LOCKED', message: 'Resource busy. Retry the staged edit later.' }
          if ([400, 413, 422].includes(error.status))
            return { ok: false, code: 'INVALID', message: 'Check the staged transaction contents.' }
          if (error.status === 404 || error.status === 409)
            return { ok: false, code: 'CONFLICT', message: 'Staged transaction is unavailable. Retry the edit.' }
        }
        throw error
      } finally {
        if (previewStageId) await cancelStage(staging, previewStageId)
      }
    },
  }
}

const directEditCount = 64
const directEditBytes = 512 * 1024
const chunkTargetBytes = 512 * 1024

type StagingOptions = {
  sceneUrl: string
  token: string
  sessionId: string
  timeoutMs: number
}
type StageEdit = {uid: string; source: string; blobId?: string}

function requestEdits(request: SharedRequest) {
  if (request.kind === 'commit') return request.edits
  if (
    (request.kind === 'acquire' || request.kind === 'preflight') &&
    request.intent.kind === 'edit'
  )
    return request.intent.edits
  return undefined
}

function directEdits(edits: SharedEdit[]) {
  return (
    edits.length <= directEditCount &&
    JSON.stringify(edits).length <= directEditBytes
  )
}

function strippedEdits(edits: SharedEdit[]): StageEdit[] {
  return edits.map(({uid, source, blobId}) =>
    blobId ? {uid, source, blobId} : {uid, source},
  )
}

function editsDigest(edits: SharedEdit[]) {
  return geometryId(
    new TextEncoder().encode(JSON.stringify(strippedEdits(edits))),
  )
}

function chunkEdits(edits: SharedEdit[]) {
  const chunks: {digest: string; edits: StageEdit[]}[] = []
  let current: StageEdit[] = []
  let bytes = 0
  const flush = () => {
    if (!current.length) return
    chunks.push({
      digest: geometryId(
        new TextEncoder().encode(JSON.stringify(current)),
      ),
      edits: current,
    })
    current = []
    bytes = 0
  }
  for (const edit of strippedEdits(edits)) {
    const size = JSON.stringify(edit).length + 1
    if (
      current.length &&
      (current.length >= maxTransactionChunkEdits ||
        bytes + size > Math.min(chunkTargetBytes, maxTransactionChunkBytes))
    )
      flush()
    current.push(edit)
    bytes += size
  }
  flush()
  if (chunks.length > maxTransactionChunks)
    throw new RangeError('Transaction exceeds the staged chunk budget')
  return chunks
}

class StageHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

function stageRequestSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function stageHeaders(options: StagingOptions) {
  return {
    Authorization: 'Bearer ' + options.token,
    'X-Scene-Client': options.sessionId,
  }
}

async function stageFetch(
  options: StagingOptions,
  method: string,
  path: string,
  body: unknown,
  signal: AbortSignal | undefined,
) {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(options.sceneUrl + path, {
        method,
        redirect: 'error',
        headers: {
          ...stageHeaders(options),
          ...(body !== undefined && {'Content-Type': 'application/json'}),
        },
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
        signal: stageRequestSignal(signal, options.timeoutMs),
      })
      if (response.ok) return await response.json() as unknown
      const message = await response.text().catch(() => '')
      if (response.status >= 500)
        throw new StageHttpError(response.status, message)
      throw new StageHttpError(
        response.status,
        message || response.statusText || 'Staged transaction rejected',
      )
    } catch (error) {
      lastError = error
      if (signal?.aborted) throw error
      if (error instanceof StageHttpError && error.status < 500) throw error
      if (attempt < 2)
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
    }
  }
  throw lastError
}

async function cancelStage(options: StagingOptions, id: string) {
  try {
    await fetch(
      options.sceneUrl + '/transactions/' + encodeURIComponent(id),
      {
        method: 'DELETE',
        redirect: 'error',
        headers: stageHeaders(options),
        signal: AbortSignal.timeout(2_000),
      },
    )
  } catch {
    // Expired manifests are removed by the authority without client cleanup.
  }
}

async function stageEdits(
  options: StagingOptions,
  request: SharedRequest,
  edits: SharedEdit[],
  signal: AbortSignal | undefined,
) {
  const id = crypto.randomUUID()
  const chunks = chunkEdits(edits)
  try {
    await stageFetch(
      options,
      'POST',
      '/transactions',
      {
        id,
        totalEdits: edits.length,
        totalChunks: chunks.length,
        digest: editsDigest(edits),
      },
      signal,
    )
    for (const [index, chunk] of chunks.entries())
      await stageFetch(
        options,
        'PUT',
        `/transactions/${id}/chunks/${index}`,
        chunk,
        signal,
      )
    let staged: SharedRequest
    if (request.kind === 'commit') {
      staged = {...request, edits: []}
    } else if (
      (request.kind === 'acquire' || request.kind === 'preflight') &&
      request.intent.kind === 'edit'
    ) {
      staged = {
        ...request,
        intent: {...request.intent, edits: []},
      }
    } else {
      throw new Error('Staged transactions require an edit request')
    }
    return {...staged, staged: id}
  } catch (error) {
    await cancelStage(options, id)
    throw error
  }
}

export interface StageSession {
  client: SharedClient
  commands: ReturnType<typeof createAgentEditApi>
  agent: ReturnType<typeof createDelegatedAgentApi>
  capabilities: typeof sharedCapabilities
  targets(): ReturnType<typeof sharedTargets>
  assetHealth(): AssetIssue[]
  join(): ReturnType<SharedClient['join']>
  close(): ReturnType<SharedClient['close']>
  recover(): ReturnType<SharedClient['recover']>
  receipt(id: string): ReturnType<SharedClient['receipt']>
}

/** The same facade is used for local and remote clients; all writes still go through the SDK. */
export function createStageSession(client: SharedClient, context?: SharedDomainContext): StageSession {
  const bus = createSharedEditBus(client)
  const commands = createAgentEditApi(bus)
  return {
    client,
    commands,
    agent: createDelegatedAgentApi(client),
    capabilities: sharedCapabilities,
    targets() {
      const snapshot = client.view().snapshot
      if (!snapshot) throw new Error('Join the scene before observing')
      return sharedTargets(snapshot.state, context, client.view().status?.access.propertyKeys)
    },
    assetHealth() {
      const snapshot = client.view().snapshot
      if (!snapshot) throw new Error('Join the scene before observing')
      return scanAssetHealth(snapshot.state, context)
    },
    join: () => client.join(),
    close: () => client.close(),
    recover: () => client.recover(),
    receipt: (id: string) => client.receipt(id),
  }
}

export function createLocalStageSession(options: Parameters<typeof createLocalEditClient>[0]): StageSession {
  return createStageSession(createLocalEditClient(options), options.domainContext)
}

export function createRemoteStageSession(options: {
  transport: SharedTransport
  pollMs?: number
  domainContext?: SharedDomainContext
}): StageSession {
  const client = createSharedClient({
    transport: options.transport,
    ...(options.pollMs === undefined ? {} : {pollMs: options.pollMs}),
  })
  return createStageSession(client, options.domainContext)
}
