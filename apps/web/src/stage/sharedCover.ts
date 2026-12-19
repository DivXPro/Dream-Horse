import type { SharedWorkbench } from '@dreamerbird/workbench'
import type { SharedClient } from '@dreamerbird/workbench/collaboration'
import type { createSceneCover } from './sceneCover.js'

// Within an incarnation the host advances once per committed edit. Fence
// reservations and presence changes advance neither revision.
const offsets = new WeakMap<SharedClient, number>()

export function registerCoverRevision(client: SharedClient, hostRevision: number, revision: number) {
  offsets.set(client, hostRevision - revision)
}

export function bindSharedCover(connection: SharedWorkbench, cover: ReturnType<typeof createSceneCover>) {
  const offset = offsets.get(connection.client)
  let last = -1
  function update() {
    const { snapshot, revision, editing, pending, draft } = connection.view()
    if (!snapshot || offset === undefined || revision !== snapshot.revision || revision === last ||
      editing || pending || draft || !connection.canEdit()) return
    last = revision
    cover.saved(snapshot.state, offset + revision)
  }
  update()
  return connection.subscribe(update)
}
