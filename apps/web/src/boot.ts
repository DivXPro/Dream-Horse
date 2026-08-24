import {
  attachPersistence,
  createHttpAssetStore,
  createHttpEntityStore,
  createHttpWorkspaceStore,
  createWorkspaceSession,
  restoreWorkspace,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type {
  AssetStore,
  EntityStore,
  PersistenceHandle,
  WorkspaceSession,
} from '@dreamloom/script-core'

export type AppBoot = {
  session: WorkspaceSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
}

const API_BASE = '/api'
const WEB_WORKSPACE_ID = 'workspace_dreamloom'
// Dexie database used by the pre-HTTP app; dropped once on boot.
const LEGACY_DB = 'dreamloom-web'

/**
 * Boots the app against the DreamLoom server: restores the workspace session
 * from the HTTP store (seeding the feature-film fixture on first run), warms
 * the entity store cache, and exposes the asset store.
 */
export async function bootApp(): Promise<AppBoot> {
  if (typeof indexedDB !== 'undefined') {
    try {
      indexedDB.deleteDatabase(LEGACY_DB)
    } catch {
      // Best-effort legacy cleanup only.
    }
  }

  const store = createHttpWorkspaceStore(API_BASE, WEB_WORKSPACE_ID)
  const snapshot = await store.readSnapshot(WEB_WORKSPACE_ID)
  const session = snapshot
    ? await restoreWorkspace(store, WEB_WORKSPACE_ID)
    : createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: WEB_WORKSPACE_ID })
  const persistence = attachPersistence(session, store)
  if (!snapshot) {
    // First boot: persist the seed as the baseline snapshot.
    await persistence.flush()
  }

  const entityStore = createHttpEntityStore(API_BASE, WEB_WORKSPACE_ID)
  await entityStore.ready
  if (!snapshot) {
    // First boot: seed the entity tables (林萧/老周/旧货码头/…) alongside the
    // document — the server holds no fixture knowledge, and the seeded doc's
    // cue/location references need dictionary entries to resolve against.
    // Write-through upserts persist to the server in the background.
    const entities = seedFeatureFilmEntities()
    for (const character of Object.values(entities.characters)) {
      entityStore.upsertCharacter(character)
    }
    for (const location of Object.values(entities.locations)) {
      entityStore.upsertLocation(location)
    }
    for (const prop of Object.values(entities.props)) {
      entityStore.upsertProp(prop)
    }
  }
  const assetStore = createHttpAssetStore(API_BASE, WEB_WORKSPACE_ID)

  return { session, entityStore, assetStore, persistence }
}
