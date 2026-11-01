import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { LoroList, LoroMap } from 'loro-crdt'
import type { LoroDoc } from 'loro-crdt'
import {
  COMPACTION_UPDATE_COUNT,
  attachPersistence,
  createLocationAndAssignToScene,
  createMemoryEntityDictionary,
  createDramaSession,
  openDramaStore,
  restoreDrama,
  seedFeatureFilm,
  DramaSnapshotInvalidError,
} from '../src/index.js'
import type { UpdateRow, DramaStore } from '../src/index.js'
import { describeDramaStoreContract } from './contracts/drama-store.contract.js'

describeDramaStoreContract('dexie', async () => {
  const store = await openDramaStore(`test-${crypto.randomUUID()}`)
  return { store, close: () => store.deleteDatabase() }
})

function failOnce(store: DramaStore): DramaStore {
  let failed = false
  return {
    ...store,
    async appendUpdates(dramaId: string, updates: Parameters<DramaStore['appendUpdates']>[1]) {
      if (!failed) {
        failed = true
        throw new Error('simulated write failure')
      }
      return store.appendUpdates(dramaId, updates)
    },
  }
}

/** 只服务 restoreDrama 的最小内存 store:返回给定快照与 updates。 */
function memorySnapshotStore(
  snapshotBytes: Uint8Array | undefined,
  updates: UpdateRow[] = [],
): DramaStore {
  const row = snapshotBytes
    ? {
        dramaId: 'fixture',
        snapshotBytes,
        frontier: '[]',
        version: new Uint8Array([1]),
        createdAt: 0,
      }
    : undefined
  const unsupported = () => Promise.reject(new Error('not implemented in memorySnapshotStore'))
  return {
    dbName: 'memory',
    deleteDatabase: unsupported,
    writeSnapshot: unsupported,
    readSnapshot: () => Promise.resolve(row),
    appendUpdates: unsupported,
    readUpdates: () => Promise.resolve(updates),
    deleteAllUpdates: unsupported,
    updateCount: () => Promise.resolve(0),
    updateBytes: () => Promise.resolve(0),
    maxSequence: () => Promise.resolve(0),
    putSuggestion: unsupported,
    getSuggestions: () => Promise.resolve([]),
    deleteSuggestion: unsupported,
    putPreference: unsupported,
    getPreference: () => Promise.resolve(undefined),
  }
}

/**
 * 绕过所有受控写入路径,直接向 Loro 文档塞一个坏 sceneHeading 节点
 * (历史上某个写入路径曾产出过这种块,且坏块会随 CRDT 历史永远存在)。
 */
function insertRawSceneHeading(
  session: ReturnType<typeof createDramaSession>,
  attrs?: Record<string, string>,
): void {
  const binding = session.getEditorBinding('episode_001')
  const doc = binding.doc as LoroDoc
  const script = doc.getContainerById(binding.containerId) as LoroMap
  const children = script.get('children') as LoroList
  const node = children.insertContainer(children.length, new LoroMap()).getAttached()!
  node.set('nodeName', 'sceneHeading')
  if (attrs) {
    const attrMap = node.getOrCreateContainer('attributes', new LoroMap())
    for (const [key, value] of Object.entries(attrs)) attrMap.set(key, value)
  }
}

describe('indexeddb persistence', () => {
  it('restores state after snapshot plus append-only updates', async () => {
    const store = await openDramaStore('test-db')
    const original = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    await attachPersistence(original, store).flush()
    const locationId = createLocationAndAssignToScene(original, dictionary, {
      sceneId: 'scene_001',
      name: '恢复地点',
    })
    await attachPersistence(original, store).flush()

    const restored = await restoreDrama(store, 'fixture')
    // The persisted drama carries the scene reference; entity data is external.
    expect(restored.getScene('scene_001')?.locationId).toBe(locationId)
    expect(dictionary.getLocations().map((item) => item.name)).toContain('恢复地点')
  })

  it('reports a write failure without losing the in-memory edit', async () => {
    const store = await openDramaStore('fail-db')
    const rejecting = failOnce(store)
    const original = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const persistence = attachPersistence(original, rejecting)
    await persistence.flush()
    createLocationAndAssignToScene(original, dictionary, { sceneId: 'scene_001', name: '失效写入' })
    await persistence.flush()

    expect(persistence.getStatus()).toEqual({ state: 'error', code: 'WRITE_FAILED' })
    expect(dictionary.getLocations().map((item) => item.name)).toContain('失效写入')
    expect(original.getScene('scene_001')?.locationId).toBeDefined()
  })

  it('compacts queued updates and keeps restoring correctly', async () => {
    const store = await openDramaStore('compact-db')
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const persistence = attachPersistence(session, store)
    await persistence.flush()

    // Fill enough update rows directly to cross the compaction threshold.
    const rows: UpdateRow[] = []
    for (let i = 1; i <= COMPACTION_UPDATE_COUNT; i += 1) {
      rows.push({
        dramaId: 'fixture',
        sequence: i,
        bytes: new Uint8Array([1]),
        createdAt: 0,
      })
    }
    await store.appendUpdates('fixture', rows)
    await persistence.flush()

    expect(await store.updateCount('fixture')).toBe(0)

    const locationId = createLocationAndAssignToScene(session, dictionary, {
      sceneId: 'scene_001',
      name: '压缩后地点',
    })
    await persistence.flush()
    const restored = await restoreDrama(store, 'fixture')
    expect(dictionary.getLocations().map((item) => item.name)).toContain('压缩后地点')
    expect(restored.getScene('scene_001')?.locationId).toBe(locationId)
  })

  it('skips a malformed newest update and opens the last valid snapshot', async () => {
    const store = await openDramaStore('malformed-db')
    const original = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    await attachPersistence(original, store).flush()
    const locationId = createLocationAndAssignToScene(original, dictionary, {
      sceneId: 'scene_001',
      name: '完好地点',
    })
    await attachPersistence(original, store).flush()
    await store.appendUpdates('fixture', [
      {
        dramaId: 'fixture',
        sequence: 99,
        bytes: new Uint8Array([0, 1, 2, 3]),
        createdAt: 0,
      },
    ])

    const restored = await restoreDrama(store, 'fixture')
    expect(restored.restoreWarnings).toHaveLength(1)
    expect(restored.restoreWarnings[0]?.code).toBe('INVALID_UPDATE')
    expect(dictionary.getLocations().map((item) => item.name)).toContain('完好地点')
    expect(restored.getScene('scene_001')?.locationId).toBe(locationId)
  })

  it('repairs a snapshot sceneHeading that lost its stable ids, and reports it', async () => {
    // 模拟历史上的坏写入:首块换成缺 blockId/sceneId 的 sceneHeading
    // (与线上 dreamloom 第 2 集的事故块同形)。
    const session = createDramaSession(seedFeatureFilm())
    const doc = session.exportSnapshot() as unknown as {
      episodes: Record<string, { blocks: Record<string, unknown>[] }>
    }
    const blockCount = doc.episodes['episode_001']!.blocks.length
    doc.episodes['episode_001']!.blocks[0] = {
      type: 'sceneHeading',
      intExt: 'INT',
      locationId: null,
      timeOfDay: '',
      status: 'draft',
      text: '',
    }
    const store = memorySnapshotStore(
      new TextEncoder().encode(JSON.stringify(doc)),
    )

    const restored = await restoreDrama(store, 'fixture')
    // 会话照常打开:坏块被补上稳定 id,其余块原样保留。
    const blocks = restored.getEpisodeBlocks('episode_001')
    expect(blocks).toHaveLength(blockCount)
    const heading = blocks[0]!
    expect(heading.type).toBe('sceneHeading')
    if (heading.type !== 'sceneHeading') throw new Error('expected a sceneHeading block')
    expect(heading.blockId).toMatch(/^block_[a-z0-9]{12}$/)
    expect(heading.sceneId).toMatch(/^scene_[a-z0-9]{12}$/)
    // 修复有告警留痕,不静默。
    expect(restored.restoreWarnings.some((w) => w.code === 'SNAPSHOT_REPAIRED')).toBe(true)
  })

  it('opens a snapshot written before the workspace→drama rename', async () => {
    // 2026-11 改名只动持久化字段名:旧快照顶层是 workspaceId,必须能原样打开,
    // 否则老剧目全部报「加载失败」。
    const session = createDramaSession(seedFeatureFilm())
    const doc = session.exportSnapshot() as unknown as Record<string, unknown>
    doc['workspaceId'] = doc['dramaId']
    delete doc['dramaId']
    const store = memorySnapshotStore(new TextEncoder().encode(JSON.stringify(doc)))

    const restored = await restoreDrama(store, 'fixture')
    expect(restored.dramaId).toBe('fixture')
    expect(restored.getEpisodeBlocks('episode_001').length).toBeGreaterThan(0)
    // 再导出时写回新字段名,旧字段不再出现。
    const exported = restored.exportSnapshot() as unknown as Record<string, unknown>
    expect(exported['dramaId']).toBe('fixture')
    expect('workspaceId' in exported).toBe(false)
    // 已知的旧格式迁移不算损坏,不产生告警。
    expect(restored.restoreWarnings).toEqual([])
  })

  it('reports an unparseable snapshot as DramaSnapshotInvalidError', async () => {
    const store = memorySnapshotStore(new TextEncoder().encode('{ not json'))
    await expect(restoreDrama(store, 'fixture')).rejects.toBeInstanceOf(DramaSnapshotInvalidError)
  })

  it('still refuses a snapshot that repair cannot make valid', async () => {
    // 非 id 类损坏(未知块类型)修不了:必须照旧拒绝,不能静默吞掉。
    const session = createDramaSession(seedFeatureFilm())
    const doc = session.exportSnapshot() as unknown as {
      episodes: Record<string, { blocks: Record<string, unknown>[] }>
    }
    doc.episodes['episode_001']!.blocks[0] = { type: 'alien', blockId: 'block_x', text: '?' }
    const store = memorySnapshotStore(
      new TextEncoder().encode(JSON.stringify(doc)),
    )

    await expect(restoreDrama(store, 'fixture')).rejects.toThrow()
  })

  it('exportSnapshot fails loudly when a sceneHeading lacks stable ids', async () => {
    const session = createDramaSession(seedFeatureFilm())
    // 绕过所有受控写入路径,直接向 Loro 文档塞一个无 attributes 的
    // sceneHeading 节点——历史上某个写入路径曾产出过这种块。
    insertRawSceneHeading(session)

    // 导出(持久化 flush 的第一步)必须当场报错,而不是把坏块静默固化进快照、
    // 留给下次启动的 zod 校验爆炸。
    expect(() => session.exportSnapshot()).toThrow(/sceneHeading/)
  })

  it('heals a sceneHeading carried by stored updates and reports SNAPSHOT_REPAIRED', async () => {
    // 快照干净、坏块活在后续 update 里(线上 dreamloom 事故同形):
    // CRDT 历史改不掉,恢复时必须自愈,否则严格导出校验让应用每次启动都炸。
    const clean = createDramaSession(seedFeatureFilm())
    const snapshotBytes = new TextEncoder().encode(JSON.stringify(clean.exportSnapshot()))
    const source = createDramaSession(seedFeatureFilm())
    insertRawSceneHeading(source, { sceneId: 'scene_b5l6zqhwozil' })
    const store = memorySnapshotStore(snapshotBytes, [
      { dramaId: 'fixture', sequence: 1, bytes: source.exportUpdate(), createdAt: 0 },
    ])

    const restored = await restoreDrama(store, 'fixture')
    const heading = restored
      .getEpisodeBlocks('episode_001')
      .find((b) => b.type === 'sceneHeading' && b.sceneId === 'scene_b5l6zqhwozil')
    // 只补缺失的 blockId:已有 sceneId 必须保留,重铸会让其下的 shots 变孤儿。
    expect(heading?.blockId).toMatch(/^block_[a-z0-9]{12}$/)
    expect(restored.restoreWarnings.some((w) => w.code === 'SNAPSHOT_REPAIRED')).toBe(true)
    expect(() => restored.exportSnapshot()).not.toThrow()
  })
})
