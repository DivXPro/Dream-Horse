import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { FullbodySolver } from '@dreamerbird/threeik/fullbody'
import { and, eq } from 'drizzle-orm'
import {
  availableEdits,
  bindEdit,
  configureSharedIK,
  geometryId,
  maxTransactionChunkEdits,
  maxTransactionChunks,
  maxTransactionEdits,
  maxTransactionSourceUnits,
  registerExternalAssetBytes,
  sharedCapabilities,
  scanAssetHealth,
  configureSharedModeling,
  createAsyncSharedAuthority,
  createSharedAuthority,
  upgradeSharedScene,
  type AuthorityRecord,
  type SharedActor,
  type SharedEdit,
  type SharedRequest,
  type SharedResult,
} from '@dreamerbird/workbench/collaboration'
import { prepareStageMigration } from '@dreamloom/stage-runtime'
import type { Db } from '../../db/index.js'
import { scene3dBlobGrants, scene3dBlobs, scene3dScenes } from '../../db/schema.js'
import type { ObjectStorage } from '../../storage/types.js'
import { recoveryLookup, recoveryVersions } from './recovery.js'
import { loadCatalog } from './catalog.js'
import {
  activateAuthority,
  listVersions,
  loadAuthority,
  loadVersion,
  restoreAuthority,
  rollbackAuthority,
  saveAuthority,
  type AuthorityWrite,
  type SceneRow,
} from './store.js'

export class StageError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

let kernel: Promise<void> | undefined
function ready() {
  // Bundled hosts supply the matching WASM resource outside the JS bundle.
  configureSharedIK(FullbodySolver)
  kernel ??= readFile(
    process.env.DREAMLOOM_STAGE_KERNEL_PATH ??
      createRequire(import.meta.url).resolve('@dreamerbird/workbench/collaboration/kernel.wasm'),
  )
    .then((bytes) => WebAssembly.instantiate(bytes))
    .then(({ instance }) => configureSharedModeling(instance))
    .catch((error) => {
      kernel = undefined
      throw error
    })
  return kernel
}

const stale = () => new StageError(409, 'Scene changed. Reload before retrying.')
const invalid = () => new StageError(422, 'Scene or asset references require repair before migration.')
type Confirmation = { sceneId: string; base: number; target: string }
type Grant = { confirmation?: Confirmation | undefined; operations: string[]; resources: string[]; maxEdits: number; ttlMs: number; history?: 'issuer' | undefined }
type Binding = {
  grant?: SharedActor['delegation']
  confirmed?: { base: number; edit: SharedEdit }
  userId: string
  scene: string
  incarnation: string
  expires: number
}
type Write = { expires?: number; scene: SceneRow; auth?: AuthorityWrite; conflict?: boolean }
type Catalog = Awaited<ReturnType<typeof loadCatalog>>
const sessionTtl = 30 * 60_000
const stageTtl = 2 * 60_000
const maxStagesPerSession = 4
const maxStagesPerScene = 32
type StagedChunk = { digest: string; edits: SharedEdit[]; sourceUnits: number }
type StagedTransaction = {
  id: string
  scene: string
  userId: string
  sessionId: string
  incarnation: string
  digest: string
  expires: number
  totalEdits: number
  totalChunks: number
  chunks: Map<number, StagedChunk>
}

type CanonicalEditSource = { uid: string; source: string; blobId?: string | undefined }

function canonicalEdits(edits: CanonicalEditSource[]) {
  return edits.map(({ uid, source, blobId }) =>
    blobId ? { uid, source, blobId } : { uid, source },
  )
}

function editsDigest(edits: CanonicalEditSource[]) {
  return geometryId(
    new TextEncoder().encode(JSON.stringify(canonicalEdits(edits))),
  )
}

// The public actor ID appears in presence, leases and receipts. Never publish
// the bearer nonce used by the browser to resume that actor.
function actorSession(scene: SceneRow, incarnation: string, userId: string, nonce: string) {
  return createHash('sha256')
    .update(JSON.stringify([scene.dramaId, scene.id, incarnation, userId, nonce]))
    .digest('hex')
}

export function createStageManager(
  db: Db,
  notify: (scene: SceneRow) => void,
  storage: ObjectStorage,
) {
  const sessions = new Map<string, Binding>()
  const queues = new Map<string, Promise<void>>()
  const active = new Map<string, ReturnType<typeof open>>()
  const stages = new Map<string, StagedTransaction>()
  const key = (scene: SceneRow) => JSON.stringify([scene.dramaId, scene.id])
  function publish(scene: SceneRow, state: unknown, collaboration = true) {
    const revision = scene.revision + 1
    try {
      notify({ ...scene, stateJson: state, collaboration, revision })
    } catch {
      // A lost notification is recoverable by polling. Never reject a durable write.
    }
    return revision
  }
  function expire() {
    const now = Date.now()
    for (const [id, binding] of sessions) if (binding.expires <= now) sessions.delete(id)
    for (const [id, owner] of active) {
      if (owner.lastUsed + sessionTtl < now && !queues.has(id)) active.delete(id)
    }
  }
  function expireStages() {
    const now = Date.now()
    for (const [id, stage] of stages)
      if (stage.expires <= now) stages.delete(id)
  }
  function stageSummary(stage: StagedTransaction) {
    return {
      id: stage.id,
      totalEdits: stage.totalEdits,
      totalChunks: stage.totalChunks,
      received: [...stage.chunks.keys()].sort((left, right) => left - right),
      ready: stage.chunks.size === stage.totalChunks,
      expires: stage.expires,
    }
  }
  function validStageSession(
    scene: SceneRow,
    userId: string,
    sessionId: string,
  ) {
    expire()
    const binding = sessions.get(sessionId)
    if (
      !binding ||
      binding.userId !== userId ||
      binding.scene !== key(scene) ||
      binding.expires <= Date.now()
    )
      throw new StageError(403, 'Invalid or expired scene session.')
    return binding
  }
  function ownedStage(
    scene: SceneRow,
    userId: string,
    sessionId: string,
    id: string,
  ) {
    expireStages()
    const stage = stages.get(id)
    if (
      !stage ||
      stage.scene !== key(scene) ||
      stage.userId !== userId ||
      stage.sessionId !== sessionId
    )
      throw new StageError(404, 'Unknown staged transaction.')
    return stage
  }
  function completeStage(
    binding: Binding,
    sessionId: string,
    scene: SceneRow,
    staged: string,
    request: SharedRequest,
  ): SharedRequest {
    const stage = ownedStage(scene, binding.userId, sessionId, staged)
    if (stage.incarnation !== binding.incarnation)
      throw new StageError(409, 'Staged transaction belongs to a replaced scene.')
    if (stage.expires <= Date.now()) {
      stages.delete(stage.id)
      throw new StageError(409, 'Staged transaction expired.')
    }
    if (stage.chunks.size !== stage.totalChunks)
      throw new StageError(409, 'Staged transaction is incomplete.')
    const edits: SharedEdit[] = []
    for (let index = 0; index < stage.totalChunks; index++)
      edits.push(...(stage.chunks.get(index)?.edits ?? []))
    if (edits.length !== stage.totalEdits)
      throw new StageError(422, 'Staged transaction edit count does not match.')
    if (editsDigest(edits) !== stage.digest)
      throw new StageError(422, 'Staged transaction digest does not match.')
    if (request.kind === 'commit') {
      if (request.edits === undefined || request.edits.length)
        throw new StageError(422, 'Staged commit must not include inline edits.')
      return { ...request, edits }
    }
    if (
      (request.kind === 'preflight' || request.kind === 'acquire') &&
      request.intent.kind === 'edit'
    ) {
      if (request.intent.edits.length)
        throw new StageError(422, 'Staged intent must not include inline edits.')
      return { ...request, intent: { ...request.intent, edits } }
    }
    throw new StageError(422, 'Staged transactions require an edit request.')
  }
  function serial<T>(scene: SceneRow, task: () => Promise<T>) {
    const id = key(scene)
    const pending = (queues.get(id) ?? Promise.resolve()).then(task)
    const done = pending.then(
      () => {},
      () => {},
    )
    queues.set(id, done)
    void done.then(() => {
      if (queues.get(id) === done) queues.delete(id)
    })
    return pending
  }
  async function read(scene: SceneRow) {
    const record = scene.collaboration && (await loadAuthority(db, scene))
    if (!record) throw new StageError(409, 'Scene has no active protocol 4 authority.')
    return record
  }
  async function stageBegin(
    scene: SceneRow,
    userId: string,
    sessionId: string,
    body: {
      id: string
      totalEdits: number
      totalChunks: number
      digest: string
    },
  ) {
    const binding = validStageSession(scene, userId, sessionId)
    const record = await read(scene)
    if (record.incarnation !== binding.incarnation)
      throw new StageError(409, 'Scene changed. Reload before staging edits.')
    expireStages()
    const existing = stages.get(body.id)
    if (existing) {
      if (
        existing.scene !== key(scene) ||
        existing.userId !== userId ||
        existing.sessionId !== sessionId ||
        existing.totalEdits !== body.totalEdits ||
        existing.totalChunks !== body.totalChunks ||
        existing.digest !== body.digest
      )
        throw new StageError(409, 'Staged transaction identifier conflict.')
      existing.expires = Date.now() + stageTtl
      return stageSummary(existing)
    }
    if (
      !Number.isSafeInteger(body.totalEdits) ||
      body.totalEdits < 1 ||
      body.totalEdits > maxTransactionEdits ||
      !Number.isSafeInteger(body.totalChunks) ||
      body.totalChunks < 1 ||
      body.totalChunks > maxTransactionChunks ||
      body.totalChunks * maxTransactionChunkEdits < body.totalEdits ||
      !/^[a-f0-9]{64}$/.test(body.digest)
    )
      throw new StageError(422, 'Invalid staged transaction limits.')
    let own = 0
    let sceneStages = 0
    for (const stage of stages.values()) {
      if (stage.scene === key(scene)) {
        sceneStages++
        if (stage.sessionId === sessionId) own++
      }
    }
    if (own >= maxStagesPerSession || sceneStages >= maxStagesPerScene)
      throw new StageError(429, 'Too many active staged transactions.')
    const stage: StagedTransaction = {
      id: body.id,
      scene: key(scene),
      userId,
      sessionId,
      incarnation: binding.incarnation,
      digest: body.digest,
      expires: Date.now() + stageTtl,
      totalEdits: body.totalEdits,
      totalChunks: body.totalChunks,
      chunks: new Map(),
    }
    stages.set(stage.id, stage)
    return stageSummary(stage)
  }
  function stageChunk(
    scene: SceneRow,
    userId: string,
    sessionId: string,
    id: string,
    index: number,
    body: {
      digest: string
      edits: {
        uid: string
        source: string
        blobId?: string | undefined
        upload?: unknown
      }[]
    },
  ) {
    validStageSession(scene, userId, sessionId)
    const stage = ownedStage(scene, userId, sessionId, id)
    if (stage.expires <= Date.now()) {
      stages.delete(stage.id)
      throw new StageError(409, 'Staged transaction expired.')
    }
    if (!Number.isSafeInteger(index) || index < 0 || index >= stage.totalChunks)
      throw new StageError(422, 'Staged chunk index is out of range.')
    if (
      !Array.isArray(body.edits) ||
      body.edits.length < 1 ||
      body.edits.length > maxTransactionChunkEdits ||
      body.edits.some(
        (edit) =>
          !edit ||
          typeof edit.uid !== 'string' ||
          typeof edit.source !== 'string' ||
          edit.upload !== undefined,
      )
    )
      throw new StageError(422, 'Invalid staged chunk contents.')
    if (editsDigest(body.edits) !== body.digest)
      throw new StageError(422, 'Staged chunk digest does not match.')
    const existing = stage.chunks.get(index)
    if (existing) {
      if (existing.digest !== body.digest)
        throw new StageError(409, 'Staged chunk already has different contents.')
      stage.expires = Date.now() + stageTtl
      return stageSummary(stage)
    }
    let sourceUnits = 0
    for (const edit of body.edits) sourceUnits += edit.source.length
    let totalEdits = body.edits.length
    let totalUnits = sourceUnits
    for (const chunk of stage.chunks.values()) {
      totalEdits += chunk.edits.length
      totalUnits += chunk.sourceUnits
    }
    if (totalEdits > stage.totalEdits)
      throw new StageError(422, 'Staged transaction exceeds its edit count.')
    if (totalUnits > maxTransactionSourceUnits)
      throw new StageError(422, 'Staged transaction exceeds its source budget.')
    stage.chunks.set(index, {
      digest: body.digest,
      edits: body.edits.map(({ uid, source, ...rest }) => ({
        uid,
        source,
        ...(rest.blobId ? { blobId: rest.blobId } : {}),
      })),
      sourceUnits,
    })
    stage.expires = Date.now() + stageTtl
    return stageSummary(stage)
  }
  function stageStatus(scene: SceneRow, userId: string, sessionId: string, id: string) {
    validStageSession(scene, userId, sessionId)
    const stage = ownedStage(scene, userId, sessionId, id)
    if (stage.expires <= Date.now()) {
      stages.delete(stage.id)
      throw new StageError(409, 'Staged transaction expired.')
    }
    return stageSummary(stage)
  }
  function stageCancel(scene: SceneRow, userId: string, sessionId: string, id: string) {
    validStageSession(scene, userId, sessionId)
    const stage = stages.get(id)
    if (
      stage &&
      stage.scene === key(scene) &&
      stage.userId === userId &&
      stage.sessionId === sessionId
    )
      stages.delete(id)
    return { cancelled: true }
  }
  async function loadExternalBlob(scene: SceneRow, blobId: string) {
    if (!/^[a-f0-9]{64}$/.test(blobId))
      throw new StageError(422, 'Invalid external asset reference.')
    const [grant] = await db
      .select({ blobId: scene3dBlobGrants.blobId })
      .from(scene3dBlobGrants)
      .where(and(
        eq(scene3dBlobGrants.dramaId, scene.dramaId),
        eq(scene3dBlobGrants.blobId, blobId),
      ))
    if (!grant)
      throw new StageError(403, 'Asset is not visible to this drama.')
    return readVerifiedBlob(blobId)
  }
  async function readVerifiedBlob(blobId: string) {
    const [blob] = await db
      .select({ id: scene3dBlobs.id })
      .from(scene3dBlobs)
      .where(eq(scene3dBlobs.id, blobId))
    if (!blob) throw new StageError(404, 'Asset blob was not found.')
    const buffer = await storage.get(`stage/${blobId}`)
    if (!buffer) throw new StageError(409, 'Asset blob is unavailable.')
    if (createHash('sha256').update(buffer).digest('hex') !== blobId)
      throw new StageError(409, 'Asset blob failed integrity verification.')
    return registerExternalAssetBytes(blobId, new Uint8Array(buffer))
  }
  async function hydrateState(scene: SceneRow, state: unknown) {
    const text = JSON.stringify(state ?? null)
    const ids = new Set<string>()
    for (const match of text.matchAll(
      /blob:([a-f0-9]{64})|"blobId":"([a-f0-9]{64})"/g,
    )) {
      ids.add((match[1] ?? match[2])!)
      if (ids.size > 512)
        throw new StageError(409, 'Scene references too many external assets.')
    }
    const pinned = new Set(scene.blobRefsJson.map(ref => ref.blobId))
    for (const blobId of ids) {
      if (pinned.has(blobId)) await readVerifiedBlob(blobId)
      else await loadExternalBlob(scene, blobId)
    }
  }
  async function resolveEdit(scene: SceneRow, edit: SharedEdit) {
    if (!edit.blobId) return edit
    if (edit.upload !== undefined)
      throw new StageError(422, 'External asset references cannot include inline bytes.')
    const bytes = await loadExternalBlob(scene, edit.blobId)
    if (geometryId(bytes) !== edit.blobId)
      throw new StageError(422, 'External asset digest does not match.')
    return {...edit, upload: bytes}
  }
  async function resolveRequest(scene: SceneRow, request: SharedRequest): Promise<SharedRequest> {
    if (request.kind === 'commit' && request.edits) {
      return {
        ...request,
        edits: await Promise.all(request.edits.map((edit) => resolveEdit(scene, edit))),
      }
    }
    if (
      (request.kind === 'preflight' || request.kind === 'acquire') &&
      request.intent.kind === 'edit'
    )
      return {
        ...request,
        intent: {
          ...request.intent,
          edits: await Promise.all(request.intent.edits.map((edit) => resolveEdit(scene, edit))),
        },
      }
    return request
  }
  async function prepare(scene: SceneRow, state: unknown) {
    await ready()
    await hydrateState(scene, state)
    const catalog = await loadCatalog(db, scene)
    try {
      const upgraded = prepareStageMigration(state, catalog.context)
      const refs = catalog.refs(upgraded)
      const record = createSharedAuthority({
        scene: scene.id,
        state: upgraded,
        domainContext: catalog.context,
        now: Date.now,
        ttl: 15000,
      }).record()
      return { record, refs }
    } catch {
      throw invalid()
    }
  }
  function actorFor(scene: SceneRow, binding: Binding, sessionId: string, canEdit: boolean): SharedActor {
    const session = actorSession(scene, binding.incarnation, binding.userId, sessionId)
    return binding.grant
      ? {
          scene: scene.id,
          session,
          canEdit,
          id: 'agent-' + session,
          type: 'agent',
          delegation: binding.grant,
        }
      : { scene: scene.id, session, canEdit, id: binding.userId, type: 'human' }
  }
  function open(scene: SceneRow, initial: AuthorityRecord, catalog: Catalog) {
    const context = catalog.context
    const upgraded = upgradeSharedScene(initial.state, context)
    const restored = upgraded === initial.state ? initial : { ...initial, state: upgraded }
    const recoveries = new Map<string, { expires: number; plan: NonNullable<ReturnType<typeof recoveryVersions>> }>()
    let previous = restored
    let current: Write | undefined
    const authority = createAsyncSharedAuthority({
      scene: scene.id,
      state: restored.state,
      restore: restored,
      domainContext: context,
      now: Date.now,
      ttl: 15000,
      async persist(record) {
        const job = current
        if (!job?.auth) throw new StageError(403, 'Editor membership required.')
        const { scene, auth } = job
        const fresh = await loadCatalog(db, scene)
        const refs = fresh.refs(record.state)
        if (job.expires !== undefined && Date.now() >= job.expires)
          throw new StageError(403, 'Grant expired.')
        const saved = await saveAuthority(db, scene, previous, record, { ...auth, ...refs })
        if (!saved) {
          job.conflict = true
          throw stale()
        }
        const changed = record.revision !== previous.revision
        previous = record
        if (changed) publish(scene, record.state)
      },
    })
    return {
      lastUsed: Date.now(),
      matches(record: AuthorityRecord) {
        return (
          record.incarnation === previous.incarnation &&
          record.revision === previous.revision &&
          record.reservedFence === previous.reservedFence
        )
      },
      revoke: authority.revoke,
      async handle(job: Write, actor: SharedActor, request: SharedRequest): Promise<SharedResult> {
        current = job
        this.lastUsed = Date.now()
        try {
          // Keep leases intact while resolving newly uploaded assets. Presence
          // heartbeats and snapshot polls need no full library scan.
          if (request.kind === 'preflight' || request.kind === 'acquire' || request.kind === 'commit') {
            Object.assign(context, (await loadCatalog(db, job.scene)).context)
          }
          const resolved = await resolveRequest(job.scene, request)
          for (const [id, entry] of recoveries) if (entry.expires <= Date.now()) recoveries.delete(id)
          const plan = request.kind === 'commit' || request.kind === 'renew'
            ? recoveries.get(request.id)?.plan
            : recoveryVersions(resolved, job.scene.revision - 1)
          if (plan && request.kind !== 'renew') {
            context.assetRecovery = await recoveryLookup(db, job.scene, previous.state, context, plan)
          }
          const result = await authority.handle(actor, resolved)
          if (result.ok && plan && result.lease) {
            recoveries.set(result.lease.id, { expires: result.lease.expires, plan })
          }
          if (result.ok && (request.kind === 'commit' || request.kind === 'release')) recoveries.delete(request.id)
          if (job.conflict) {
            active.delete(key(scene))
            return { ok: false, code: 'CONFLICT', message: stale().message }
          }
          return result
        } finally {
          delete context.assetRecovery
          current = undefined
        }
      },
    }
  }
  function switched(scene: SceneRow, record: AuthorityRecord) {
    active.delete(key(scene))
    return {
      revision: publish(scene, record.state),
      incarnation: record.incarnation,
      authorityRevision: record.revision,
    }
  }
  return {
    stageBegin,
    async prepareImport(source: SceneRow) {
      const { record, refs } = await prepare(source, source.stateJson)
      const blobs = new Set(source.blobRefsJson.map(ref => ref.blobId))
      const entries = new Set(source.libraryEntryIdsJson)
      if (refs.blobIds.some(id => !blobs.has(id)) || refs.entryIds.some(id => !entries.has(id)))
        throw invalid()
      return record.state
    },
    stageChunk,
    stageStatus,
    stageCancel,
    async capabilities(scene: SceneRow, userId: string, canEdit: boolean) {
      const record = await read(scene)
      await ready()
      const { context } = await loadCatalog(db, scene)
      const authority = createSharedAuthority({
        scene: scene.id,
        state: record.state,
        restore: record,
        domainContext: context,
        now: Date.now,
        ttl: 15000,
      })
      const result = authority.handle(
        { id: userId, session: randomUUID(), type: 'human', scene: scene.id, canEdit },
        { kind: 'inspect' },
      )
      if (!result.ok || !result.status) throw stale()
      return {
        revision: record.revision,
        canEdit,
        operations: availableEdits(result.status).map((e) => e.operation),
        access: result.status.access,
      }
    },
    async health(scene: SceneRow) {
      const { context } = await loadCatalog(db, scene)
      if (!scene.collaboration) return { revision: scene.revision, issues: scanAssetHealth(scene.stateJson, context) }
      const record = await read(scene)
      return {
        revision: scene.revision, incarnation: record.incarnation, authorityRevision: record.revision,
        issues: scanAssetHealth(record.state, context),
      }
    },
    async delegate(scene: SceneRow, userId: string, options: Grant) {
      expire()
      const { incarnation, revision } = await read(scene)
      const { operations, resources, maxEdits, ttlMs } = options
      if (
        !operations.length ||
        operations.some((op) => !Object.hasOwn(sharedCapabilities, op)) ||
        !resources.length ||
        resources.some((id) => !id.trim()) ||
        maxEdits < 1 ||
        maxEdits > maxTransactionEdits ||
        ttlMs < 1000 ||
        ttlMs > 300000
      )
        throw new StageError(400, 'Invalid delegation scope.')
      const destructive = operations.find(op => op === 'forget_scene' || op === 'delete_asset')
      const { confirmation } = options
      if (destructive || confirmation) {
        if (!confirmation || !destructive || operations.length !== 1 || maxEdits !== 1 ||
            confirmation.sceneId !== scene.id || (confirmation.target === 'scene:Scene') !== (destructive === 'forget_scene')) {
          throw new StageError(400, 'Confirm a single scene or asset operation.')
        }
        if (confirmation.base !== revision) throw stale()
      }
      const expires = Date.now() + ttlMs
      const sessionId = randomUUID()
      sessions.set(sessionId, {
        userId,
        scene: key(scene),
        incarnation,
        expires,
        ...(confirmation && destructive && {
          confirmed: { base: revision, edit: bindEdit(confirmation.target, { operation: destructive, args: [] }) },
        }),
        grant: {
          from: userId,
          ...(options.history === 'issuer' && { issuerHistory: true as const }),
          operations: [...operations],
          resources: [...resources],
          maxEdits,
          expires,
        },
      })
      return { sessionId, incarnation, revision, expires }
    },
    revoke(scene: SceneRow, userId: string, id: string) {
      return serial(scene, async () => {
        const binding = sessions.get(id)
        if (!binding?.grant || binding.scene !== key(scene) || binding.userId !== userId)
          throw new StageError(404, 'Unknown delegation.')
        sessions.delete(id)
        await active.get(key(scene))?.revoke(actorFor(scene, binding, id, false))
        return { revoked: true }
      })
    },
    async preflight(scene: SceneRow) {
      if (scene.collaboration) throw stale()
      await prepare(scene, scene.stateJson)
      return { ok: true, revision: scene.revision }
    },
    activate(scene: SceneRow, auth: AuthorityWrite) {
      return serial(scene, async () => {
        if (scene.collaboration) throw stale()
        const { record, refs } = await prepare(scene, scene.stateJson)
        if (!(await activateAuthority(db, scene, record, { ...auth, ...refs }))) throw stale()
        return switched(scene, record)
      })
    },
    async versions(scene: SceneRow) {
      await read(scene)
      return { versions: await listVersions(db, scene) }
    },
    restore(scene: SceneRow, revision: number, auth: AuthorityWrite) {
      return serial(scene, async () => {
        const previous = await read(scene)
        const version = await loadVersion(db, scene, revision)
        if (!version) throw new StageError(404, 'Unknown scene version.')
        const { record, refs } = await prepare(scene, version.state)
        if (!(await restoreAuthority(db, scene, previous, record, { ...auth, ...refs }))) throw stale()
        return switched(scene, record)
      })
    },
    rollback(scene: SceneRow, auth: AuthorityWrite) {
      return serial(scene, async () => {
        const record = await read(scene)
        if (!(await rollbackAuthority(db, scene, record, auth))) throw stale()
        active.delete(key(scene))
        return { revision: publish(scene, undefined, false) }
      })
    },
    async session(scene: SceneRow, userId: string, canEdit: boolean, resume?: string) {
      expire()
      const { incarnation, revision, audit } = await read(scene)
      const sessionId = resume ?? randomUUID()
      const identity = actorSession(scene, incarnation, userId, sessionId)
      if (resume) {
        const existing = sessions.get(resume)
        if (existing?.grant) throw new StageError(403, 'Cannot resume a delegation.')
        if (
          !(
            existing &&
            existing.scene === key(scene) &&
            existing.userId === userId &&
            existing.incarnation === incarnation
          ) &&
          !audit.some(
            (r) => r.actor.type === 'human' && r.actor.session === identity && r.actor.id === userId,
          )
        ) {
          throw new StageError(403, 'Unknown session for this scene.')
        }
      }
      sessions.set(sessionId, { userId, scene: key(scene), incarnation, expires: Date.now() + sessionTtl })
      return { sessionId, incarnation, revision, hostRevision: scene.revision, canEdit }
    },
    protocol(
      scene: SceneRow,
      userId: string,
      canEdit: boolean,
      sessionId: string,
      request: SharedRequest,
      auth?: AuthorityWrite,
      staged?: string,
    ) {
      return serial(scene, async () => {
        const id = key(scene)
        const binding = sessions.get(sessionId)
        if (!binding || binding.userId !== userId || binding.scene !== id || binding.expires <= Date.now())
          throw new StageError(403, 'Invalid or expired scene session.')
        const [row] = await db
          .select()
          .from(scene3dScenes)
          .where(and(eq(scene3dScenes.id, scene.id), eq(scene3dScenes.dramaId, scene.dramaId)))
        if (!row) throw stale()
        const record = await read(row)
        if (record.incarnation !== binding.incarnation) throw stale()
        let owner = active.get(id)
        if (!owner?.matches(record)) {
          await ready()
          await hydrateState(row, record)
          owner = open(row, record, await loadCatalog(db, row))
          active.set(id, owner)
        }
        if (!binding.grant) binding.expires = Date.now() + sessionTtl
        const actor = actorFor(row, binding, sessionId, canEdit)
        if (staged && request.kind === 'commit' && !stages.has(staged)) {
          const replayed = await owner.handle(
            { scene: row, expires: binding.expires, ...(canEdit && auth ? { auth } : {}) },
            actor,
            { kind: 'receipt', requestId: request.requestId },
          )
          if (replayed.ok) return replayed
        }
        const expanded = staged
          ? completeStage(binding, sessionId, row, staged, request)
          : request
        const confirmed = binding.confirmed
        if (confirmed && (expanded.kind === 'acquire' || expanded.kind === 'preflight' || expanded.kind === 'commit')) {
          const edits = expanded.kind === 'commit' ? expanded.edits ?? [confirmed.edit]
            : expanded.intent.kind === 'edit' ? expanded.intent.edits : undefined
          if ((expanded.kind !== 'commit' && expanded.base !== confirmed.base) ||
              edits?.length !== 1 || edits[0]?.uid !== confirmed.edit.uid || edits[0].source !== confirmed.edit.source ||
              edits[0].upload || edits[0].blobId) {
            throw new StageError(403, 'Operation outside confirmed scope.')
          }
        }
        const result = await owner.handle(
          { scene: row, expires: binding.expires, ...(canEdit && auth ? { auth } : {}) },
          actor,
          expanded,
        )
        if (staged && request.kind !== 'preflight') stages.delete(staged)
        if (request.kind === 'leave') sessions.delete(sessionId)
        return result
      })
    },
  }
}
