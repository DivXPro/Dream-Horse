import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { and, eq } from 'drizzle-orm'
import {
  availableEdits,
  sharedCapabilities,
  scanAssetHealth,
  configureSharedModeling,
  createAsyncSharedAuthority,
  createSharedAuthority,
  type AuthorityRecord,
  type SharedActor,
  type SharedRequest,
  type SharedResult,
} from '@dreamerbird/workbench/collaboration'
import { prepareStageMigration } from '@dreamloom/stage-runtime'
import type { Db } from '../../db/index.js'
import { scene3dScenes } from '../../db/schema.js'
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
type Grant = { operations: string[]; resources: string[]; maxEdits: number; ttlMs: number }
type Binding = {
  grant?: SharedActor['delegation']
  userId: string
  scene: string
  incarnation: string
  expires: number
}
type Write = { expires?: number; scene: SceneRow; auth?: AuthorityWrite; conflict?: boolean }
type Catalog = Awaited<ReturnType<typeof loadCatalog>>
const sessionTtl = 30 * 60_000

// The public actor ID appears in presence, leases and receipts. Never publish
// the bearer nonce used by the browser to resume that actor.
function actorSession(scene: SceneRow, incarnation: string, userId: string, nonce: string) {
  return createHash('sha256')
    .update(JSON.stringify([scene.dramaId, scene.id, incarnation, userId, nonce]))
    .digest('hex')
}

export function createStageManager(db: Db, notify: (scene: SceneRow) => void) {
  const sessions = new Map<string, Binding>()
  const queues = new Map<string, Promise<void>>()
  const active = new Map<string, ReturnType<typeof open>>()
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
  async function prepare(scene: SceneRow, state: unknown) {
    await ready()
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
    let previous = initial
    const context = catalog.context
    let current: Write | undefined
    const authority = createAsyncSharedAuthority({
      scene: scene.id,
      state: initial.state,
      restore: initial,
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
          const result = await authority.handle(actor, request)
          if (job.conflict) {
            active.delete(key(scene))
            return { ok: false, code: 'CONFLICT', message: stale().message }
          }
          return result
        } finally {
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
      return { revision: scene.revision, issues: scanAssetHealth(scene.stateJson, context) }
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
        maxEdits > 64 ||
        ttlMs < 1000 ||
        ttlMs > 300000
      )
        throw new StageError(400, 'Invalid delegation scope.')
      const expires = Date.now() + ttlMs
      const sessionId = randomUUID()
      sessions.set(sessionId, {
        userId,
        scene: key(scene),
        incarnation,
        expires,
        grant: {
          from: userId,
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
          owner = open(row, record, await loadCatalog(db, row))
          active.set(id, owner)
        }
        if (!binding.grant) binding.expires = Date.now() + sessionTtl
        const actor = actorFor(row, binding, sessionId, canEdit)
        const result = await owner.handle(
          { scene: row, expires: binding.expires, ...(canEdit && auth ? { auth } : {}) },
          actor,
          request,
        )
        if (request.kind === 'leave') sessions.delete(sessionId)
        return result
      })
    },
  }
}
