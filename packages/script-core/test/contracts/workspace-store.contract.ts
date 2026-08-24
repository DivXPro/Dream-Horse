import { describe, expect, test } from 'vitest'
import type { UpdateRow, WorkspaceStore } from '../../src/storage/indexeddb-store.js'

/**
 * Implementation-agnostic contract for the WorkspaceStore interface. Every
 * store implementation (Dexie/IndexedDB, in-memory, HTTP) must pass this same
 * suite. `makeStore` is invoked once per test case and must return an isolated
 * store; `close` releases it.
 *
 * Note on sequences: implementations may assign update sequences themselves
 * (the HTTP store's server assigns contiguous sequences starting at
 * maxSequence+1), so this suite only pins relative ordering and contiguous
 * sequences — not client-chosen or gap sequences.
 */
export function describeWorkspaceStoreContract(
  name: string,
  makeStore: () => Promise<{ store: WorkspaceStore; close(): Promise<void> }>,
): void {
  describe(`WorkspaceStore contract: ${name}`, () => {
    test('snapshot round-trip', async () => {
      const { store, close } = await makeStore()
      try {
        await store.writeSnapshot({
          workspaceId: 'w1',
          snapshotBytes: new Uint8Array([1, 2, 3]),
          frontier: '[]',
          version: new Uint8Array([4]),
          createdAt: 1,
        })
        const row = await store.readSnapshot('w1')
        expect([...(row?.snapshotBytes ?? [])]).toEqual([1, 2, 3])
        expect(row?.frontier).toBe('[]')
        expect([...(row?.version ?? [])]).toEqual([4])
        expect(row?.createdAt).toBe(1)
      } finally {
        await close()
      }
    })

    test('readSnapshot returns undefined for an unknown workspace', async () => {
      const { store, close } = await makeStore()
      try {
        expect(await store.readSnapshot('missing')).toBeUndefined()
      } finally {
        await close()
      }
    })

    test('writeSnapshot overwrites the previous snapshot', async () => {
      const { store, close } = await makeStore()
      try {
        await store.writeSnapshot({
          workspaceId: 'w1',
          snapshotBytes: new Uint8Array([1]),
          frontier: '[]',
          version: new Uint8Array([1]),
          createdAt: 1,
        })
        await store.writeSnapshot({
          workspaceId: 'w1',
          snapshotBytes: new Uint8Array([9, 9]),
          frontier: '[["a",1]]',
          version: new Uint8Array([2]),
          createdAt: 2,
        })
        const row = await store.readSnapshot('w1')
        expect([...(row?.snapshotBytes ?? [])]).toEqual([9, 9])
        expect(row?.createdAt).toBe(2)
      } finally {
        await close()
      }
    })

    test('updates append, read back in sequence order, and delete', async () => {
      const { store, close } = await makeStore()
      try {
        const rows: UpdateRow[] = [
          { workspaceId: 'w1', sequence: 1, bytes: new Uint8Array([1]), createdAt: 1 },
          { workspaceId: 'w1', sequence: 2, bytes: new Uint8Array([2, 2]), createdAt: 2 },
          { workspaceId: 'w1', sequence: 3, bytes: new Uint8Array([3, 3, 3]), createdAt: 3 },
        ]
        await store.appendUpdates('w1', rows)

        const read = await store.readUpdates('w1')
        expect(read.map((row) => row.sequence)).toEqual([1, 2, 3])
        expect([...(read[1]?.bytes ?? [])]).toEqual([2, 2])

        await store.deleteAllUpdates('w1')
        expect(await store.readUpdates('w1')).toEqual([])
      } finally {
        await close()
      }
    })

    test('appendUpdates with an empty array is a no-op', async () => {
      const { store, close } = await makeStore()
      try {
        await store.appendUpdates('w1', [])
        expect(await store.readUpdates('w1')).toEqual([])
        expect(await store.updateCount('w1')).toBe(0)
      } finally {
        await close()
      }
    })

    test('updateCount, updateBytes and maxSequence track appended rows', async () => {
      const { store, close } = await makeStore()
      try {
        expect(await store.updateCount('w1')).toBe(0)
        expect(await store.updateBytes('w1')).toBe(0)
        expect(await store.maxSequence('w1')).toBe(0)

        await store.appendUpdates('w1', [
          { workspaceId: 'w1', sequence: 1, bytes: new Uint8Array([1, 2]), createdAt: 1 },
          { workspaceId: 'w1', sequence: 2, bytes: new Uint8Array([1, 2, 3]), createdAt: 2 },
        ])
        expect(await store.updateCount('w1')).toBe(2)
        expect(await store.updateBytes('w1')).toBe(5)
        expect(await store.maxSequence('w1')).toBe(2)

        await store.deleteAllUpdates('w1')
        expect(await store.updateCount('w1')).toBe(0)
        expect(await store.updateBytes('w1')).toBe(0)
        expect(await store.maxSequence('w1')).toBe(0)
      } finally {
        await close()
      }
    })

    test('updates are isolated per workspace', async () => {
      const { store, close } = await makeStore()
      try {
        await store.appendUpdates('w1', [
          { workspaceId: 'w1', sequence: 1, bytes: new Uint8Array([1]), createdAt: 1 },
        ])
        await store.appendUpdates('w2', [
          { workspaceId: 'w2', sequence: 1, bytes: new Uint8Array([2]), createdAt: 1 },
          { workspaceId: 'w2', sequence: 2, bytes: new Uint8Array([3]), createdAt: 2 },
        ])
        expect(await store.updateCount('w1')).toBe(1)
        expect(await store.updateCount('w2')).toBe(2)
        await store.deleteAllUpdates('w1')
        expect(await store.readUpdates('w1')).toEqual([])
        expect(await store.updateCount('w2')).toBe(2)
      } finally {
        await close()
      }
    })

    test('preferences read back, overwrite, and miss cleanly', async () => {
      const { store, close } = await makeStore()
      try {
        expect(await store.getPreference('w1', 'theme')).toBeUndefined()

        await store.putPreference('w1', 'theme', 'dark')
        expect(await store.getPreference('w1', 'theme')).toBe('dark')

        await store.putPreference('w1', 'theme', 'light')
        expect(await store.getPreference('w1', 'theme')).toBe('light')

        await store.putPreference('w1', 'fontSize', 14)
        expect(await store.getPreference('w1', 'fontSize')).toBe(14)
        expect(await store.getPreference('w1', 'theme')).toBe('light')
      } finally {
        await close()
      }
    })

    test('suggestions put, list, overwrite per block, and delete', async () => {
      const { store, close } = await makeStore()
      try {
        expect(await store.getSuggestions('w1')).toEqual([])

        await store.putSuggestion({
          workspaceId: 'w1',
          blockId: 'block_1',
          payload: { name: '陈默' },
          sourceVersion: 1,
        })
        await store.putSuggestion({
          workspaceId: 'w1',
          blockId: 'block_2',
          payload: { name: '怀表' },
          sourceVersion: 2,
        })
        expect(await store.getSuggestions('w1')).toHaveLength(2)

        // Same blockId overwrites instead of duplicating.
        await store.putSuggestion({
          workspaceId: 'w1',
          blockId: 'block_1',
          payload: { name: '陈默(改)' },
          sourceVersion: 3,
        })
        const afterOverwrite = await store.getSuggestions('w1')
        expect(afterOverwrite).toHaveLength(2)
        const overwritten = afterOverwrite.find((row) => row.blockId === 'block_1')
        expect(overwritten?.payload).toEqual({ name: '陈默(改)' })
        expect(overwritten?.sourceVersion).toBe(3)

        await store.deleteSuggestion('w1', 'block_1')
        const remaining = await store.getSuggestions('w1')
        expect(remaining).toHaveLength(1)
        expect(remaining[0]?.blockId).toBe('block_2')
      } finally {
        await close()
      }
    })

    test('suggestions are isolated per workspace', async () => {
      const { store, close } = await makeStore()
      try {
        await store.putSuggestion({
          workspaceId: 'w1',
          blockId: 'block_1',
          payload: { name: '陈默' },
          sourceVersion: 1,
        })
        expect(await store.getSuggestions('w2')).toEqual([])
        await store.deleteSuggestion('w2', 'block_1')
        expect(await store.getSuggestions('w1')).toHaveLength(1)
      } finally {
        await close()
      }
    })
  })
}
