import {
  attachPersistence,
  createHttpAssetStore,
  createHttpEntityStore,
  createHttpWorkspaceStore,
  createWorkspaceSession,
  restoreWorkspace,
  seedFeatureFilm,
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
  const assetStore = createHttpAssetStore(API_BASE, WEB_WORKSPACE_ID)

  return { session, entityStore, assetStore, persistence }
}
