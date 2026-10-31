import { LoroDoc, LoroList, LoroMap, LoroText, UndoManager, VersionVector } from 'loro-crdt'
import type { ContainerID } from 'loro-crdt'
import { DEFAULT_FORMAT_CONFIG, DEFAULT_PRODUCTION_SETTINGS, ScriptFormatConfigSchema, ProductionSettingsSchema, createId } from './schema.js'
import type {
  BlockId,
  CharacterId,
  EpisodeId,
  EpisodeSnapshot,
  InlineMention,
  IntExt,
  LocationId,
  ProductionSettings,
  ProductionRoll,
  ProductionRollId,
  ProductionShot,
  ProductionShotId,
  Scene,
  SceneId,
  SceneProduction,
  SceneStatus,
  ScriptBlockType,
  ScriptFormat,
  ScriptNode,
  ScriptFormatConfig,
  Shot,
  ShotId,
  TransitionKind,
  WorkspaceId,
  WorkspaceSnapshot,
} from './schema.js'
import {
  getEpisodeProjection,
  getSceneProjection,
  getWorkspaceStats,
} from './projection.js'
import type {
  EpisodeProjection,
  SceneProjection,
  WorkspaceStats,
} from './projection.js'
import type { EntityDictionary } from './entity-dictionary.js'

/**
 * The editor-specific bridge handed to the React package. Application React
 * components never receive raw Loro containers and never call this bridge
 * directly; only the Tiptap/Loro-ProseMirror integration uses it.
 */
export type EditorBinding = {
  doc: LoroDoc
  containerId: ContainerID
}

export type SceneDeletionImpact = {
  shots: number
  productionShots: number
  productionRolls: number
}

const WORKSPACE_KEY = 'workspace'
const ROOT_NODE_NAME = 'script'
const SEED_ORIGIN = 'sys:seed'

/**
 * Recorded by `restoreWorkspace` when a stored update cannot be applied, or
 * when the snapshot itself had to be repaired to open. The last valid
 * snapshot still opens; only the malformed update is skipped / the repaired
 * blocks are reported.
 */
export type RestoreWarning =
  | {
      code: 'INVALID_UPDATE'
      sequence: number
      message: string
    }
  | {
      code: 'SNAPSHOT_REPAIRED'
      message: string
    }
// Fixed peer used while seeding so two replicas built from the same snapshot
// produce the identical Loro container graph. Subsequent session ops switch to
// a unique peer, so concurrent edits still merge cleanly.
const SEED_PEER = 42424242

function generatePeerId(): number {
  return Math.floor(Math.random() * 0x7fffffff) + 1
}

const scriptKey = (episodeId: EpisodeId): string => `script:${episodeId}`

// ─── Loro tree helpers ──────────────────────────────────────────────────────
//
// The script document inside a `script:${episodeId}` map follows the
// `loro-prosemirror` encoding: a root LoroMap with `nodeName`, `attributes`
// (LoroMap) and `children` (LoroList). Each non-text block node is a LoroMap
// `{ nodeName, attributes, children }`; its `children` holds one LoroText with
// the block's text content.

function getScriptMap(doc: LoroDoc, episodeId: EpisodeId): LoroMap {
  return doc.getMap(scriptKey(episodeId))
}

/** The shared cross-peer map of all shots, keyed by ShotId. */
function getShotsMap(doc: LoroDoc): LoroMap {
  return doc.getMap(WORKSPACE_KEY).ensureMergeableMap('shots')
}

/** The shared cross-peer map of all production shots, keyed by ProductionShotId. */
function getProductionShotsMap(doc: LoroDoc): LoroMap {
  return doc.getMap(WORKSPACE_KEY).ensureMergeableMap('productionShots')
}

/** The shared cross-peer map of all production rolls, keyed by ProductionRollId. */
function getProductionRollsMap(doc: LoroDoc): LoroMap {
  return doc.getMap(WORKSPACE_KEY).ensureMergeableMap('productionRolls')
}

function getScriptChildren(script: LoroMap): LoroList {
  return script.getOrCreateContainer('children', new LoroList())
}

function getNodeAttrs(node: LoroMap): LoroMap {
  return node.getOrCreateContainer('attributes', new LoroMap())
}

function getNodeText(node: LoroMap): string {
  const children = node.get('children') as LoroList | undefined
  if (!children || children.length === 0) return ''
  // A block's inline content is a list of LoroText runs interleaved with
  // atom LoroMaps (character mentions); the plain text is the concatenation
  // of the runs — atoms contribute no characters.
  let text = ''
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i)
    if (child instanceof LoroText) text += child.toString()
  }
  return text
}

/** Inline character mentions of a block, with offsets into its plain text. */
function getNodeMentions(node: LoroMap): InlineMention[] {
  const children = node.get('children') as LoroList | undefined
  if (!children) return []
  const mentions: InlineMention[] = []
  let textLength = 0
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i)
    if (child instanceof LoroText) {
      textLength += child.length
    } else if (child instanceof LoroMap && child.get('nodeName') === 'characterMention') {
      const attrs = child.get('attributes') as LoroMap | undefined
      const characterId = attrs?.get('characterId') as CharacterId | undefined
      if (characterId) mentions.push({ characterId, index: textLength })
    }
  }
  return mentions
}

function setNodeText(node: LoroMap, text: string): void {
  const children = node.get('children') as LoroList | undefined
  if (children && children.length > 0) {
    const first = children.get(0)
    if (first instanceof LoroText) {
      if (first.toString() !== text) {
        first.delete(0, first.length)
        first.insert(0, text)
      }
      return
    }
  }
  const target = node.getOrCreateContainer('children', new LoroList())
  const textContainer = target.insertContainer(0, new LoroText()).getAttached()!
  textContainer.insert(0, text)
}

// ─── Workspace session ──────────────────────────────────────────────────────

/**
 * Owns one Loro `ProjectWorkspaceDoc` per project. Exposes domain commands
 * (via `commands.ts`), read-only selectors, subscriptions and the update
 * boundary. No raw Loro container leaks into the React UI.
 */
export class WorkspaceSession {
  readonly workspaceId: WorkspaceId
  /** Warnings raised by `restoreWorkspace` when stored updates were skipped. */
  restoreWarnings: RestoreWarning[] = []

  private readonly doc: LoroDoc
  private readonly undoManager: UndoManager
  private readonly listeners = new Set<() => void>()
  /** Bumped by deleteScene so a mounted editor rebuilds from Loro. */
  private deleteRevision = 0

  constructor(snapshot?: WorkspaceSnapshot, workspaceId?: WorkspaceId) {
    this.workspaceId = (workspaceId ?? snapshot?.workspaceId ?? 'workspace_local') as WorkspaceId
    this.doc = new LoroDoc()
    if (snapshot) {
      this.doc.setPeerId(SEED_PEER)
      this.seed(snapshot)
    }
    this.doc.setPeerId(generatePeerId())
    this.undoManager = new UndoManager(this.doc, { mergeInterval: 0 })
    // Never record seeding or remote import commits in the undo stack.
    this.undoManager.addExcludeOriginPrefix('sys:')
    this.doc.subscribe(() => {
      for (const listener of this.listeners) {
        listener()
      }
    })
  }

  // ── lifecycle ──────────────────────────────────────────────────────────

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeLocalUpdates(listener: (bytes: Uint8Array) => void): () => void {
    return this.doc.subscribeLocalUpdates(listener)
  }

  exportUpdate(): Uint8Array {
    return this.doc.export({ mode: 'update' })
  }

  /** Current Loro frontier, used as the snapshot checkpoint marker. */
  getFrontier(): { peer: string; counter: number }[] {
    return this.doc.frontiers().map((item) => ({
      peer: String(item.peer),
      counter: item.counter,
    }))
  }

  /** Encoded version vector of the current document state. */
  getVersionBytes(): Uint8Array {
    return this.doc.version().encode()
  }

  /** Export only the updates that happened since the given encoded version. */
  exportUpdateFrom(versionBytes: Uint8Array): Uint8Array {
    return this.doc.export({ mode: 'update', from: VersionVector.decode(versionBytes) })
  }

  importUpdate(update: Uint8Array): string[] {
    this.doc.import(update)
    return this.repairMissingSceneHeadingIds()
  }

  importBatch(updates: Uint8Array[]): string[] {
    this.doc.importBatch(updates)
    return this.repairMissingSceneHeadingIds()
  }

  /**
   * 同步/恢复导入的数据可能携带历史坏块(某个写入路径曾产出缺稳定 id 的
   * sceneHeading;坏块活在 CRDT 历史里,改不掉、会随同步继续分发)。导入后
   * 自愈:只补缺失字段——已有 sceneId 必须原样保留,重铸会让挂在它下面的
   * shots/制片数据变孤儿。返回每条修复的人类可读记录,供恢复流程留痕。
   */
  private repairMissingSceneHeadingIds(): string[] {
    const notes: string[] = []
    for (const episodeId of this.getEpisodeIds()) {
      const script = getScriptMap(this.doc, episodeId)
      const children = script.get('children') as LoroList | undefined
      if (!children) continue
      for (let i = 0; i < children.length; i++) {
        const child = children.get(i)
        if (!(child instanceof LoroMap) || child.get('nodeName') !== 'sceneHeading') continue
        const attrs = child.get('attributes') as LoroMap | undefined
        const missing: string[] = []
        const blockId = attrs?.get('blockId')
        const sceneId = attrs?.get('sceneId')
        if (typeof blockId !== 'string' || blockId === '') missing.push('blockId')
        if (typeof sceneId !== 'string' || sceneId === '') missing.push('sceneId')
        if (missing.length === 0) continue
        const target = attrs ?? getNodeAttrs(child)
        if (missing.includes('blockId')) target.set('blockId', createId('block'))
        if (missing.includes('sceneId')) target.set('sceneId', createId('scene'))
        notes.push(
          `第 ${i + 1} 块(${episodeId})sceneHeading 缺 ${missing.join(' 与 ')},已补发新 id`,
        )
      }
    }
    return notes
  }

  exportSnapshot(): WorkspaceSnapshot {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const workspaceId = workspace.get('workspaceId') as string
    const episodesRecord: Record<string, EpisodeSnapshot> = {}
    const episodesMeta = workspace.get('episodes') as LoroMap | undefined
    if (episodesMeta) {
      const episodeJson = episodesMeta.toJSON() as Record<string, { episodeId: string; title: string }>
      for (const [episodeId, meta] of Object.entries(episodeJson)) {
        const script = getScriptMap(this.doc, episodeId as EpisodeId)
        episodesRecord[episodeId] = {
          episodeId: meta.episodeId,
          title: meta.title,
          // 导出即持久化的第一步:严格校验,sceneHeading 缺稳定 id 当场炸,
          // 而不是把坏块静默固化进快照、留给下次启动的 zod 校验爆炸。
          blocks: decodeScriptTree(script, true),
        }
      }
    }

    const shotsRaw = this.doc.getMap(WORKSPACE_KEY).get('shots') as LoroMap | undefined
    const shotsRecord = shotsRaw
      ? (shotsRaw.toJSON() as Record<string, Shot>)
      : undefined

    const productionShotsRaw = workspace.get('productionShots') as LoroMap | undefined
    const productionShotsRecord = productionShotsRaw
      ? (productionShotsRaw.toJSON() as Record<string, ProductionShot>)
      : undefined

    const productionRollsRaw = workspace.get('productionRolls') as LoroMap | undefined
    const productionRollsRecord = productionRollsRaw
      ? (productionRollsRaw.toJSON() as Record<string, ProductionRoll>)
      : undefined

    const productionRaw = workspace.get('production') as LoroMap | undefined
    const productionRecord = productionRaw
      ? (productionRaw.toJSON() as Record<string, SceneProduction>)
      : undefined

    return {
      workspaceId: workspaceId as WorkspaceId,
      episodes: episodesRecord,
      ...(shotsRecord && Object.keys(shotsRecord).length > 0 ? { shots: shotsRecord } : {}),
      ...(productionShotsRecord && Object.keys(productionShotsRecord).length > 0
        ? { productionShots: productionShotsRecord }
        : {}),
      ...(productionRollsRecord && Object.keys(productionRollsRecord).length > 0
        ? { productionRolls: productionRollsRecord }
        : {}),
      ...(productionRecord && Object.keys(productionRecord).length > 0
        ? { production: productionRecord }
        : {}),
      productionSettings: this.getProductionSettings(),
    }
  }

  undo(): boolean {
    return this.undoManager.undo()
  }

  redo(): boolean {
    return this.undoManager.redo()
  }

  canUndo(): boolean {
    return this.undoManager.canUndo()
  }

  canRedo(): boolean {
    return this.undoManager.canRedo()
  }

  getEditorBinding(episodeId: EpisodeId): EditorBinding {
    const map = this.doc.getMap(scriptKey(episodeId))
    return { doc: this.doc, containerId: map.id }
  }

  // ── selectors ──────────────────────────────────────────────────────────

  /**
   * Derived scene projection: finds the `sceneHeading` block with the given
   * stable `sceneId` and reads its confirmed references. Scenes are never an
   * independently authoritative table.
   */
  getScene(sceneId: SceneId): Scene | undefined {
    for (const episodeId of this.getEpisodeIds()) {
      const script = getScriptMap(this.doc, episodeId)
      const children = getScriptChildren(script)
      let order = 0
      for (let i = 0; i < children.length; i++) {
        const child = children.get(i)
        if (!(child instanceof LoroMap) || child.get('nodeName') !== 'sceneHeading') {
          continue
        }
        const attrs = getNodeAttrs(child)
        if (attrs.get('sceneId') === sceneId) {
          return {
            id: sceneId,
            episodeId,
            headingBlockId: attrs.get('blockId') as BlockId,
            locationId: (attrs.get('locationId') as LocationId | undefined) ?? null,
            order,
            status: (attrs.get('status') as SceneStatus | undefined) ?? 'draft',
          }
        }
        order += 1
      }
    }
    return undefined
  }

  // ── scene deletion ──────────────────────────────────────────────────────

  /** Counts of child records a hard delete would remove with the scene. */
  getSceneDeletionImpact(sceneId: SceneId): SceneDeletionImpact | undefined {
    if (!this.getScene(sceneId)) return undefined
    const shots = Object.values(getShotsMap(this.doc).toJSON() as Record<string, Shot>).filter(
      (item) => item.sceneId === sceneId,
    ).length
    const productionShots = Object.values(
      getProductionShotsMap(this.doc).toJSON() as Record<string, ProductionShot>,
    ).filter((item) => item.sceneId === sceneId).length
    const productionRolls = Object.values(
      getProductionRollsMap(this.doc).toJSON() as Record<string, ProductionRoll>,
    ).filter((item) => item.sceneId === sceneId).length
    return { shots, productionShots, productionRolls }
  }

  /** Bumped by deleteScene; mounted editors rebuild from Loro on change. */
  getDeleteRevision(): number {
    return this.deleteRevision
  }

  /**
   * Hard-delete one scene: remove its heading and following blocks, and (with
   * `cascadeShots`) its storyboard shots, production shots/rolls and per-scene
   * production record. Assets and generation jobs are intentionally untouched.
   * The last remaining scene cannot be deleted. Call inside `transaction()`.
   */
  deleteSceneRef(sceneId: SceneId, cascadeShots: boolean): SceneDeletionImpact {
    const scene = this.getScene(sceneId)
    if (!scene) throw new Error(`scene ${sceneId} not found`)
    const children = getScriptChildren(getScriptMap(this.doc, scene.episodeId))
    const headingIndex = findSceneHeadingIndex(this.doc, scene.episodeId, sceneId)
    if (headingIndex === undefined) throw new Error(`scene ${sceneId} heading missing`)

    let end = children.length
    let sceneCount = 0
    for (let i = 0; i < children.length; i++) {
      const child = children.get(i)
      if (!(child instanceof LoroMap) || child.get('nodeName') !== 'sceneHeading') continue
      sceneCount += 1
      if (i > headingIndex && end === children.length) end = i
    }
    if (sceneCount <= 1) throw new Error('cannot delete the last scene')

    const impact = this.getSceneDeletionImpact(sceneId)!
    if (impact.shots + impact.productionShots + impact.productionRolls > 0 && !cascadeShots) {
      throw new Error('scene has child records; cascade confirmation required')
    }

    children.delete(headingIndex, end - headingIndex)

    if (cascadeShots) {
      const shotsMap = getShotsMap(this.doc)
      for (const [shotId, item] of Object.entries(shotsMap.toJSON() as Record<string, Shot>)) {
        if (item.sceneId === sceneId) shotsMap.delete(shotId)
      }

      const productionShotsMap = getProductionShotsMap(this.doc)
      const rollIds = new Set<string>()
      for (const [shotId, item] of Object.entries(
        productionShotsMap.toJSON() as Record<string, ProductionShot>,
      )) {
        if (item.sceneId !== sceneId) continue
        productionShotsMap.delete(shotId)
        if (item.rollId) rollIds.add(item.rollId)
      }

      const rollsMap = getProductionRollsMap(this.doc)
      for (const [rollId, item] of Object.entries(
        rollsMap.toJSON() as Record<string, ProductionRoll>,
      )) {
        if (item.sceneId !== sceneId) continue
        rollsMap.delete(rollId)
        rollIds.add(rollId)
      }

      if (rollIds.size > 0) {
        for (const shotId of Object.keys(productionShotsMap.toJSON() as Record<string, ProductionShot>)) {
          const item = productionShotsMap.get(shotId) as ProductionShot | undefined
          if (item?.rollId && rollIds.has(item.rollId)) productionShotsMap.delete(shotId)
        }
      }

      const production = this.doc.getMap(WORKSPACE_KEY).get('production') as LoroMap | undefined
      production?.delete(sceneId)
    }

    this.deleteRevision += 1
    return impact
  }

  // ── storyboard shots ───────────────────────────────────────────────────

  getShot(shotId: ShotId): Shot | undefined {
    const raw = getShotsMap(this.doc).get(shotId) as Shot | undefined
    return raw ? { ...raw } : undefined
  }

  /** Shots of one scene, sorted by `order`. */
  getShotsByScene(sceneId: SceneId): Shot[] {
    const json = getShotsMap(this.doc).toJSON() as Record<string, Shot>
    return Object.values(json)
      .filter((shot) => shot.sceneId === sceneId)
      .map((shot) => ({ ...shot }))
      .sort((a, b) => a.order - b.order)
  }

  upsertShot(shot: Shot): void {
    this.transaction(() => {
      getShotsMap(this.doc).set(shot.id, { ...shot })
    }, 'upsertShot')
  }

  deleteShot(shotId: ShotId): void {
    const shot = this.getShot(shotId)
    this.transaction(() => {
      const map = getShotsMap(this.doc)
      map.delete(shotId)
      if (shot) {
        const siblings = this.getShotsByScene(shot.sceneId)
        for (let i = 0; i < siblings.length; i++) {
          const sibling = siblings[i]!
          if (sibling.order !== i) {
            map.set(sibling.id, { ...sibling, order: i })
          }
        }
      }
    }, 'deleteShot')
  }

  /**
   * Swap a shot's order with its neighbor within the same scene. A no-op at
   * the boundaries; never crosses scenes.
   */
  moveShot(shotId: ShotId, direction: 'up' | 'down'): void {
    const shot = this.getShot(shotId)
    if (!shot) return
    const siblings = this.getShotsByScene(shot.sceneId)
    const index = siblings.findIndex((item) => item.id === shotId)
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (index === -1 || targetIndex < 0 || targetIndex >= siblings.length) return
    const neighbor = siblings[targetIndex]!
    this.transaction(() => {
      const map = getShotsMap(this.doc)
      map.set(shot.id, { ...shot, order: neighbor.order })
      map.set(neighbor.id, { ...neighbor, order: shot.order })
    }, 'moveShot')
  }

  /**
   * Persist a shot's canvas position (drag end). Does not change `order`;
   * reordering stays with moveShot's ←/→ buttons.
   */
  moveShotOnCanvas(shotId: ShotId, x: number, y: number): void {
    const shot = this.getShot(shotId)
    if (!shot) return
    this.upsertShot({ ...shot, canvasX: x, canvasY: y })
  }

  /** Clear canvas coordinates of every shot in the scene (整理画布). */
  resetSceneCanvas(sceneId: SceneId): void {
    this.transaction(() => {
      const map = getShotsMap(this.doc)
      for (const shot of this.getShotsByScene(sceneId)) {
        if (shot.canvasX !== undefined || shot.canvasY !== undefined) {
          const next = { ...shot }
          delete next.canvasX
          delete next.canvasY
          map.set(shot.id, next)
        }
      }
    }, 'resetSceneCanvas')
  }

  // ── production rolls (制片胶卷) ─────────────────────────────────────────

  getProductionRoll(rollId: ProductionRollId): ProductionRoll | undefined {
    const raw = getProductionRollsMap(this.doc).get(rollId) as ProductionRoll | undefined
    return raw ? { ...raw } : undefined
  }

  /** Production rolls of one scene, sorted by `order`. */
  getProductionRollsByScene(sceneId: SceneId): ProductionRoll[] {
    const json = getProductionRollsMap(this.doc).toJSON() as Record<string, ProductionRoll>
    return Object.values(json)
      .filter((roll) => roll.sceneId === sceneId)
      .map((roll) => ({ ...roll }))
      .sort((a, b) => a.order - b.order)
  }

  upsertProductionRoll(roll: ProductionRoll): void {
    this.transaction(() => {
      getProductionRollsMap(this.doc).set(roll.id, { ...roll })
    }, 'upsertProductionRoll')
  }

  /** Deletes the roll together with all of its shots; recompacts roll orders. */
  deleteProductionRoll(rollId: ProductionRollId): void {
    const roll = this.getProductionRoll(rollId)
    this.transaction(() => {
      const rollsMap = getProductionRollsMap(this.doc)
      rollsMap.delete(rollId)
      if (!roll) return
      const shotsMap = getProductionShotsMap(this.doc)
      for (const shot of this.getProductionShotsByRoll(rollId)) {
        shotsMap.delete(shot.id)
      }
      const siblings = this.getProductionRollsByScene(roll.sceneId)
      for (let i = 0; i < siblings.length; i++) {
        const sibling = siblings[i]!
        if (sibling.order !== i) {
          rollsMap.set(sibling.id, { ...sibling, order: i })
        }
      }
    }, 'deleteProductionRoll')
  }

  // ── production shots (制片分镜) ─────────────────────────────────────────

  getProductionShot(shotId: ProductionShotId): ProductionShot | undefined {
    const raw = getProductionShotsMap(this.doc).get(shotId) as ProductionShot | undefined
    return raw ? { ...raw } : undefined
  }

  /** Production shots of one scene, sorted by `order`. */
  getProductionShotsByScene(sceneId: SceneId): ProductionShot[] {
    const json = getProductionShotsMap(this.doc).toJSON() as Record<string, ProductionShot>
    return Object.values(json)
      .filter((shot) => shot.sceneId === sceneId)
      .map((shot) => ({ ...shot }))
      .sort((a, b) => a.order - b.order)
  }

  /** Production shots of one roll, sorted by 卷内 `order`. */
  getProductionShotsByRoll(rollId: ProductionRollId): ProductionShot[] {
    const json = getProductionShotsMap(this.doc).toJSON() as Record<string, ProductionShot>
    return Object.values(json)
      .filter((shot) => shot.rollId === rollId)
      .map((shot) => ({ ...shot }))
      .sort((a, b) => a.order - b.order)
  }

  upsertProductionShot(shot: ProductionShot): void {
    this.transaction(() => {
      getProductionShotsMap(this.doc).set(shot.id, { ...shot })
    }, 'upsertProductionShot')
  }

  deleteProductionShot(shotId: ProductionShotId): void {
    const shot = this.getProductionShot(shotId)
    this.transaction(() => {
      const map = getProductionShotsMap(this.doc)
      map.delete(shotId)
      if (shot) {
        // order 语义是卷内顺序:重排只看同卷兄弟;无 rollId 的旧数据退回场级。
        const siblings = shot.rollId
          ? this.getProductionShotsByRoll(shot.rollId)
          : this.getProductionShotsByScene(shot.sceneId)
        for (let i = 0; i < siblings.length; i++) {
          const sibling = siblings[i]!
          if (sibling.order !== i) {
            map.set(sibling.id, { ...sibling, order: i })
          }
        }
      }
    }, 'deleteProductionShot')
  }

  /** 把分镜移到另一卷尾部(同场内跨道移动),源卷 order 重排。 */
  moveProductionShotToRoll(shotId: ProductionShotId, targetRollId: ProductionRollId): void {
    const shot = this.getProductionShot(shotId)
    if (!shot || shot.rollId === targetRollId) return
    this.transaction(() => {
      const map = getProductionShotsMap(this.doc)
      const targetSiblings = this.getProductionShotsByRoll(targetRollId)
      map.set(shotId, { ...shot, rollId: targetRollId, order: targetSiblings.length })
      if (shot.rollId) {
        const sourceSiblings = this.getProductionShotsByRoll(shot.rollId)
        for (let i = 0; i < sourceSiblings.length; i++) {
          const sibling = sourceSiblings[i]!
          if (sibling.order !== i) {
            map.set(sibling.id, { ...sibling, order: i })
          }
        }
      }
    }, 'moveProductionShotToRoll')
  }

  getEpisodeIds(): EpisodeId[] {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const episodes = workspace.get('episodes') as LoroMap | undefined
    // Loro map key order is not insertion order; sorted for deterministic consumption.
    return episodes ? (Object.keys(episodes.toJSON()) as EpisodeId[]).sort() : []
  }

  /** Returns the block's node type name, or `undefined` if the block does not exist. */
  getBlockNodeName(blockId: BlockId): ScriptBlockType | undefined {
    const found = findBlockNode(this.doc, blockId)
    return found ? (found.node.get('nodeName') as ScriptBlockType) : undefined
  }

  /** Decodes an episode's script tree into semantic block nodes. */
  getEpisodeBlocks(episodeId: EpisodeId): ScriptNode[] {
    return decodeScriptTree(getScriptMap(this.doc, episodeId))
  }

  getEpisodeTitle(episodeId: EpisodeId): string | undefined {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const episodes = workspace.get('episodes') as LoroMap | undefined
    const meta = episodes?.get(episodeId) as { episodeId: string; title: string } | undefined
    return meta?.title
  }

  getPreferredFormat(): ScriptFormat {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const settings = workspace.get('settings') as LoroMap | undefined
    const value = settings?.get('preferredFormat')
    return value === 'asian' ? 'asian' : 'hollywood'
  }

  setPreferredFormat(format: ScriptFormat): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const settings = workspace.ensureMergeableMap('settings')
    this.transaction(() => {
      settings.set('preferredFormat', format)
    }, 'setPreferredFormat')
  }

  getFormatConfig(): ScriptFormatConfig {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const settings = workspace.get('settings') as LoroMap | undefined
    const stored = settings?.get('formatConfig') as Record<string, unknown> | undefined
    const parsed = ScriptFormatConfigSchema.safeParse(stored)
    return parsed.success ? parsed.data : { ...DEFAULT_FORMAT_CONFIG }
  }

  setFormatConfig(config: ScriptFormatConfig): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const settings = workspace.ensureMergeableMap('settings')
    this.transaction(() => {
      settings.set('formatConfig', { ...config })
    }, 'setFormatConfig')
  }

  // ── production (制片) ──────────────────────────────────────────────────

  /** Per-scene roll state; every scene implicitly has one (empty until used). */
  getSceneProduction(sceneId: SceneId): SceneProduction {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const production = workspace.get('production') as LoroMap | undefined
    const raw = production?.get(sceneId) as Omit<SceneProduction, 'sceneId'> | undefined
    return { sceneId, ...(raw ?? {}) }
  }

  patchSceneProduction(sceneId: SceneId, patch: Partial<Omit<SceneProduction, 'sceneId'>>): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const production = workspace.ensureMergeableMap('production')
    this.transaction(() => {
      const current = this.getSceneProduction(sceneId)
      production.set(sceneId, { ...current, ...patch, sceneId })
    }, 'patchSceneProduction')
  }

  getProductionSettings(): ProductionSettings {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const settings = workspace.get('settings') as LoroMap | undefined
    const stored = settings?.get('production') as Record<string, unknown> | undefined
    const parsed = ProductionSettingsSchema.safeParse(stored)
    return parsed.success
      ? { ...DEFAULT_PRODUCTION_SETTINGS, ...parsed.data }
      : { ...DEFAULT_PRODUCTION_SETTINGS }
  }

  setProductionSettings(settings: ProductionSettings): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const container = workspace.ensureMergeableMap('settings')
    this.transaction(() => {
      container.set('production', { ...settings })
    }, 'setProductionSettings')
  }

  getWorkspaceStats(dictionary: EntityDictionary): WorkspaceStats {
    return getWorkspaceStats(this, dictionary)
  }

  getEpisodeProjection(dictionary: EntityDictionary, episodeId: EpisodeId): EpisodeProjection {
    return getEpisodeProjection(this, dictionary, episodeId)
  }

  getSceneProjection(dictionary: EntityDictionary, sceneId: SceneId): SceneProjection | undefined {
    return getSceneProjection(this, dictionary, sceneId)
  }

  /** Text content of a block, or `undefined` if the block does not exist. */
  getBlockText(blockId: BlockId): string | undefined {
    const found = findBlockNode(this.doc, blockId)
    return found ? getNodeText(found.node) : undefined
  }

  /** Replace a block's text content. Intended for test/editor internals. */
  setBlockText(blockId: BlockId, text: string): void {
    const found = findBlockNode(this.doc, blockId)
    if (found) setNodeText(found.node, text)
  }

  /** The episode that owns a block, or `undefined`. */
  getBlockEpisode(blockId: BlockId): EpisodeId | undefined {
    return findBlockNode(this.doc, blockId)?.episodeId
  }

  /**
   * Content-derived revision of a block, used to detect stale parser
   * suggestions. Changes when the block's text changes.
   */
  getBlockVersion(blockId: BlockId): number {
    const found = findBlockNode(this.doc, blockId)
    if (!found) return 0
    const text = getNodeText(found.node)
    let hash = 0
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) | 0
    }
    return hash
  }

  /** The scene whose block range contains the given block, if any. */
  getSceneContainingBlock(dictionary: EntityDictionary, blockId: BlockId): SceneProjection | undefined {
    for (const episodeId of this.getEpisodeIds()) {
      const episode = getEpisodeProjection(this, dictionary, episodeId)
      const scene = episode.scenes.find((item) => item.blockIds.includes(blockId))
      if (scene) return scene
    }
    return undefined
  }

  // ── command-internal write helpers ─────────────────────────────────────
  //
  // Commands run every write through `transaction()` so one public command is
  // exactly one Loro commit. These helpers take only domain values, never Loro
  // types.

  transaction(fn: () => void, message: string, origin = 'local'): void {
    fn()
    this.doc.commit({ message, origin })
  }

  /**
   * Create an episode: meta entry in the shared `episodes` map plus an
   * initial tree of one blank sceneHeading and one blank action block, so the
   * editor and outline open on valid content. Call inside `transaction()`.
   */
  createEpisodeTree(input: { title: string }): { episodeId: EpisodeId } {
    const episodeId = createId('episode') as EpisodeId
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const episodes = workspace.ensureMergeableMap('episodes')
    episodes.set(episodeId, { episodeId, title: input.title })

    const script = getScriptMap(this.doc, episodeId)
    script.set('nodeName', ROOT_NODE_NAME)
    this.insertSceneHeading({
      episodeId,
      afterSceneId: undefined,
      heading: { intExt: 'INT', timeOfDay: '' },
    })
    const children = getScriptChildren(script)
    const action = children.insertContainer(children.length, new LoroMap()).getAttached()!
    writeNode(action, { type: 'action', blockId: `block_${randomSuffix()}` as BlockId, text: '' })
    return { episodeId }
  }

  /** Rename an episode's meta title. Call inside `transaction()`. */
  renameEpisodeMeta(input: { episodeId: EpisodeId; title: string }): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const episodes = workspace.get('episodes') as LoroMap | undefined
    const meta = episodes?.get(input.episodeId) as { episodeId: string; title: string } | undefined
    if (!meta) throw new Error(`episode ${input.episodeId} not found`)
    episodes!.set(input.episodeId, { ...meta, title: input.title })
  }

  /**
   * Delete an episode: drop the meta entry and clear its script tree. The
   * root `script:<id>` LoroMap itself stays (Loro root containers cannot be
   * removed) but is left empty, and `getEpisodeIds()` reads only the meta
   * map, so the episode is gone from every API surface. Call inside
   * `transaction()`.
   */
  deleteEpisodeTree(episodeId: EpisodeId): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const episodes = workspace.get('episodes') as LoroMap | undefined
    episodes?.delete(episodeId)
    const children = getScriptChildren(getScriptMap(this.doc, episodeId))
    if (children.length > 0) children.delete(0, children.length)
  }

  setSceneLocationRef(sceneId: SceneId, locationId: LocationId | null): void {
    for (const episodeId of this.getEpisodeIds()) {
      const index = findSceneHeadingIndex(this.doc, episodeId, sceneId)
      if (index !== undefined) {
        const node = getScriptChildren(getScriptMap(this.doc, episodeId)).get(index)
        if (node instanceof LoroMap) {
          const attrs = getNodeAttrs(node)
          if (locationId === null) {
            attrs.delete('locationId')
          } else {
            attrs.set('locationId', locationId)
          }
        }
        return
      }
    }
  }

  setSceneStatusRef(sceneId: SceneId, status: SceneStatus): void {
    for (const episodeId of this.getEpisodeIds()) {
      const index = findSceneHeadingIndex(this.doc, episodeId, sceneId)
      if (index !== undefined) {
        const node = getScriptChildren(getScriptMap(this.doc, episodeId)).get(index)
        if (node instanceof LoroMap) {
          getNodeAttrs(node).set('status', status)
        }
        return
      }
    }
  }

  setBlockCharacterRef(blockId: BlockId, characterId: CharacterId | null): void {
    const found = findBlockNode(this.doc, blockId)
    if (!found) return
    const attrs = getNodeAttrs(found.node)
    if (characterId === null) {
      attrs.delete('characterId')
    } else {
      attrs.set('characterId', characterId)
    }
  }

  insertSceneHeading(input: {
    episodeId: EpisodeId
    afterSceneId: SceneId | undefined
    heading: { intExt: IntExt; timeOfDay: string; text?: string; locationId?: LocationId | null }
  }): { blockId: BlockId; sceneId: SceneId } {
    const blockId = `block_${randomSuffix()}` as BlockId
    const sceneId = `scene_${randomSuffix()}` as SceneId
    const script = getScriptMap(this.doc, input.episodeId)
    const children = getScriptChildren(script)

    let insertPos = children.length
    if (input.afterSceneId) {
      const afterIndex = findSceneHeadingIndex(this.doc, input.episodeId, input.afterSceneId)
      if (afterIndex !== undefined) insertPos = afterIndex + 1
    }

    const node = children.insertContainer(insertPos, new LoroMap()).getAttached()!
    node.set('nodeName', 'sceneHeading')
    const attrs = getNodeAttrs(node)
    attrs.set('blockId', blockId)
    attrs.set('sceneId', sceneId)
    attrs.set('intExt', input.heading.intExt)
    attrs.set('timeOfDay', input.heading.timeOfDay)
    if (input.heading.locationId) attrs.set('locationId', input.heading.locationId)
    setNodeText(node, input.heading.text ?? '')
    return { blockId, sceneId }
  }

  /**
   * Insert fully-formed content nodes into a scene: after `afterBlockId`, or at
   * the scene's end (just before the next scene heading) by default. The nodes
   * carry their own stable `blockId`s (assigned by the calling command). Call
   * inside `transaction()`.
   */
  insertContentBlocks(input: {
    episodeId: EpisodeId
    sceneId: SceneId
    afterBlockId: BlockId | undefined
    nodes: ScriptNode[]
  }): void {
    const children = getScriptChildren(getScriptMap(this.doc, input.episodeId))
    const headingIndex = findSceneHeadingIndex(this.doc, input.episodeId, input.sceneId)
    if (headingIndex === undefined) throw new Error(`scene ${input.sceneId} heading missing`)

    let insertPos = children.length
    if (input.afterBlockId) {
      const found = findBlockNode(this.doc, input.afterBlockId)
      if (!found || found.episodeId !== input.episodeId) {
        throw new Error(`block ${input.afterBlockId} not found in episode`)
      }
      insertPos = found.index + 1
    } else {
      for (let i = headingIndex + 1; i < children.length; i++) {
        const child = children.get(i)
        if (child instanceof LoroMap && child.get('nodeName') === 'sceneHeading') {
          insertPos = i
          break
        }
      }
    }

    for (const node of input.nodes) {
      const container = children.insertContainer(insertPos++, new LoroMap()).getAttached()!
      writeNode(container, node)
    }
  }

  /**
   * Move a non-heading block into another scene in the same episode. The block
   * keeps its stable `blockId` and attributes; its container is recreated at
   * the target position (this is not a `LoroMovableList` move).
   */
  moveBlockNode(blockId: BlockId, toSceneId: SceneId, afterBlockId?: BlockId): void {
    const found = findBlockNode(this.doc, blockId)
    if (!found) throw new Error(`block ${blockId} not found`)
    if (found.node.get('nodeName') === 'sceneHeading') {
      throw new Error('cannot move a scene heading block')
    }

    const toScene = this.getScene(toSceneId)
    if (!toScene) throw new Error(`scene ${toSceneId} not found`)
    if (toScene.episodeId !== found.episodeId) {
      throw new Error('cross-episode moves are not supported yet')
    }

    const children = found.children
    const fromIndex = found.index
    const toHeadingIndex = findSceneHeadingIndex(this.doc, toScene.episodeId, toSceneId)
    if (toHeadingIndex === undefined) throw new Error(`scene ${toSceneId} heading missing`)

    let insertAfter = toHeadingIndex
    if (afterBlockId) {
      const after = findBlockNode(this.doc, afterBlockId)
      if (!after || after.episodeId !== toScene.episodeId) {
        throw new Error(`block ${afterBlockId} not found in target scene`)
      }
      insertAfter = after.index
    }

    const nodeData = decodeNode(found.node)
    children.delete(fromIndex, 1)

    // Adjust the insert point when the removed block preceded it.
    let targetPos = insertAfter + 1
    if (fromIndex < targetPos) targetPos -= 1

    const replacement = children.insertContainer(targetPos, new LoroMap()).getAttached()!
    writeNode(replacement, nodeData)
  }

  // ── seeding ────────────────────────────────────────────────────────────

  private seed(snapshot: WorkspaceSnapshot): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    workspace.set('workspaceId', snapshot.workspaceId)

    // Shared cross-peer containers: episode/settings metadata use
    // `ensureMergeable*` so two independently-seeded replicas converge.
    const episodes = workspace.ensureMergeableMap('episodes')
    const settings = workspace.ensureMergeableMap('settings')
    settings.set('preferredFormat', 'hollywood')

    for (const [episodeId, episode] of Object.entries(snapshot.episodes)) {
      episodes.set(episodeId, { episodeId, title: episode.title })
      const script = this.doc.getMap(scriptKey(episodeId as EpisodeId))
      writeScriptTree(script, episode.blocks)
    }

    if (snapshot.shots) {
      const shots = workspace.ensureMergeableMap('shots')
      for (const [shotId, shot] of Object.entries(snapshot.shots)) {
        shots.set(shotId, { ...shot })
      }
    }

    if (snapshot.productionShots) {
      const productionShots = workspace.ensureMergeableMap('productionShots')
      for (const [shotId, shot] of Object.entries(snapshot.productionShots)) {
        productionShots.set(shotId, { ...shot })
      }
    }

    if (snapshot.productionRolls) {
      const productionRolls = workspace.ensureMergeableMap('productionRolls')
      for (const [rollId, roll] of Object.entries(snapshot.productionRolls)) {
        productionRolls.set(rollId, { ...roll })
      }
    }

    if (snapshot.production) {
      const production = workspace.ensureMergeableMap('production')
      for (const [sceneId, record] of Object.entries(snapshot.production)) {
        production.set(sceneId, { ...record, sceneId })
      }
    }

    this.migrateLegacyProductionRolls()

    if (snapshot.productionSettings) {
      settings.set('production', { ...snapshot.productionSettings })
    }

    this.doc.commit({ message: 'seed-workspace', origin: SEED_ORIGIN })
  }

  /**
   * 旧快照没有 productionRolls:按场景合成单卷,归入缺 rollId 的既有分镜,
   * 并把 SceneProduction 已下沉的生成字段(keyframeMode/continuity/
   * videoSelectedAssetId)带到合成卷后从场级记录清除。卷 id 由 sceneId
   * 确定性推导,保证从同一快照种出的两个副本得到同一 Loro 图。
   */
  private migrateLegacyProductionRolls(): void {
    const workspace = this.doc.getMap(WORKSPACE_KEY)
    const shotsRaw = workspace.get('productionShots') as LoroMap | undefined
    const productionRaw = workspace.get('production') as LoroMap | undefined
    const shotsJson = (shotsRaw?.toJSON() ?? {}) as Record<string, ProductionShot>
    const productionJson = (productionRaw?.toJSON() ?? {}) as Record<string, SceneProduction>
    const rollsJson = getProductionRollsMap(this.doc).toJSON() as Record<string, ProductionRoll>

    // 需要迁移的场景:有缺 rollId 的分镜,或场级记录里还留着已下沉的字段。
    const legacyScenes = new Set<SceneId>()
    for (const shot of Object.values(shotsJson)) {
      if (shot.rollId === undefined) legacyScenes.add(shot.sceneId)
    }
    for (const record of Object.values(productionJson)) {
      if (
        record.keyframeMode !== undefined ||
        record.continuity !== undefined ||
        record.videoSelectedAssetId !== undefined
      ) {
        legacyScenes.add(record.sceneId)
      }
    }
    if (legacyScenes.size === 0) return

    const rollsMap = getProductionRollsMap(this.doc)
    const scenesWithRoll = new Set(Object.values(rollsJson).map((roll) => roll.sceneId))
    for (const sceneId of [...legacyScenes].sort()) {
      const record = productionJson[sceneId]
      // 已下沉字段无论是否合成新卷都要从场级清除,避免双数据源漂移。
      if (record && productionRaw) {
        const cleaned = { ...record }
        delete cleaned.keyframeMode
        delete cleaned.continuity
        delete cleaned.videoSelectedAssetId
        productionRaw.set(sceneId, cleaned)
      }
      if (scenesWithRoll.has(sceneId)) continue
      const sceneShots = Object.values(shotsJson).filter((shot) => shot.sceneId === sceneId)
      const episodeId = sceneShots[0]?.episodeId ?? this.getScene(sceneId)?.episodeId
      if (!episodeId) continue
      const rollId = `proll_mig_${sceneId}` as ProductionRollId
      rollsMap.set(rollId, {
        id: rollId,
        episodeId,
        sceneId,
        order: 0,
        ...(record?.keyframeMode ? { keyframeMode: record.keyframeMode } : {}),
        ...(record?.continuity ? { continuity: record.continuity } : {}),
        ...(record?.videoSelectedAssetId
          ? { videoSelectedAssetId: record.videoSelectedAssetId }
          : {}),
        createdAt: 0,
      })
      const shotsMap = getProductionShotsMap(this.doc)
      for (const shot of sceneShots) {
        if (shot.rollId === undefined) shotsMap.set(shot.id, { ...shot, rollId })
      }
    }
  }
}

// ─── factory helpers ────────────────────────────────────────────────────────

export function createWorkspaceSession(snapshot?: WorkspaceSnapshot): WorkspaceSession {
  return new WorkspaceSession(snapshot)
}

export function exportWorkspaceSnapshot(session: WorkspaceSession): WorkspaceSnapshot {
  return session.exportSnapshot()
}

function randomSuffix(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (let i = 0; i < 12; i++) {
    out += alphabet.charAt(Math.floor(Math.random() * alphabet.length))
  }
  return out
}

// ─── tree encoding ──────────────────────────────────────────────────────────

function writeScriptTree(script: LoroMap, blocks: ScriptNode[]): void {
  script.set('nodeName', ROOT_NODE_NAME)
  const children = getScriptChildren(script)
  for (const block of blocks) {
    const node = children.insertContainer(children.length, new LoroMap()).getAttached()!
    writeNode(node, block)
  }
}

function writeNode(node: LoroMap, block: ScriptNode): void {
  node.set('nodeName', block.type)
  const attrs = getNodeAttrs(node)
  switch (block.type) {
    case 'sceneHeading':
      attrs.set('blockId', block.blockId)
      attrs.set('sceneId', block.sceneId)
      attrs.set('intExt', block.intExt)
      if (block.locationId) attrs.set('locationId', block.locationId)
      attrs.set('timeOfDay', block.timeOfDay)
      attrs.set('status', block.status)
      break
    case 'action':
      attrs.set('blockId', block.blockId)
      break
    case 'characterCue':
      attrs.set('blockId', block.blockId)
      if (block.characterId) attrs.set('characterId', block.characterId)
      break
    case 'parenthetical':
      attrs.set('blockId', block.blockId)
      break
    case 'dialogue':
      attrs.set('blockId', block.blockId)
      break
    case 'transition':
      attrs.set('blockId', block.blockId)
      if (block.kind) attrs.set('kind', block.kind)
      break
    case 'subtitle':
      attrs.set('blockId', block.blockId)
      break
    case 'note':
      attrs.set('blockId', block.blockId)
      attrs.set('visibility', block.visibility)
      break
  }
  writeNodeContent(node, block)
}

/**
 * Write a block's inline content: the plain text plus any character-mention
 * atoms interleaved at their text offsets, matching the loro-prosemirror
 * encoding (LoroText runs and atom LoroMaps in one `children` list) so the
 * editor binding reads back the identical node structure.
 */
function writeNodeContent(node: LoroMap, block: ScriptNode): void {
  const mentions =
    'mentions' in block && block.mentions
      ? [...block.mentions].sort((a, b) => a.index - b.index)
      : []
  if (mentions.length === 0) {
    setNodeText(node, block.text)
    return
  }
  const children = node.getOrCreateContainer('children', new LoroList())
  let cursor = 0
  for (const mention of mentions) {
    const index = Math.min(Math.max(mention.index, cursor), block.text.length)
    if (index > cursor) {
      const run = children.insertContainer(children.length, new LoroText()).getAttached()!
      run.insert(0, block.text.slice(cursor, index))
    }
    const atom = children.insertContainer(children.length, new LoroMap()).getAttached()!
    atom.set('nodeName', 'characterMention')
    getNodeAttrs(atom).set('characterId', mention.characterId)
    atom.getOrCreateContainer('children', new LoroList())
    cursor = index
  }
  if (cursor < block.text.length) {
    const run = children.insertContainer(children.length, new LoroText()).getAttached()!
    run.insert(0, block.text.slice(cursor))
  }
}

function decodeScriptTree(script: LoroMap, strict = false): ScriptNode[] {
  const children = script.get('children') as LoroList | undefined
  if (!children) return []
  const nodes: ScriptNode[] = []
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i)
    if (child instanceof LoroMap) {
      nodes.push(decodeNode(child, strict))
    }
  }
  return nodes
}

function decodeNode(node: LoroMap, strict = false): ScriptNode {
  const type = node.get('nodeName') as ScriptNode['type']
  const attrs = node.get('attributes') as LoroMap | undefined
  const text = getNodeText(node)
  const blockId = (attrs?.get('blockId') as BlockId | undefined) ?? ('' as BlockId)
  // Only prose blocks can hold inline mentions (structured blocks are
  // text-only by schema). Omit the field entirely when there are none.
  const mentions = getNodeMentions(node)
  const withMentions = mentions.length > 0 ? { mentions } : {}
  switch (type) {
    case 'sceneHeading': {
      const sceneId = attrs?.get('sceneId') as SceneId | undefined
      if (strict && (blockId === '' || sceneId === undefined)) {
        // 写入不变量:sceneHeading 必须带稳定 id(经 insertSceneHeading 或
        // 编辑器 defaultAttrsForType/block-convert 创建)。缺 id 说明有写入
        // 路径绕过了受控创建——在导出(持久化)时当场失败,别静默落盘。
        throw new Error(
          `sceneHeading 缺少稳定 id(blockId=${JSON.stringify(blockId)}, sceneId=${JSON.stringify(sceneId)}):所有创建路径都必须经 insertSceneHeading / defaultAttrsForType`,
        )
      }
      return {
        type,
        blockId,
        sceneId: sceneId as SceneId,
        intExt: (attrs?.get('intExt') as IntExt) ?? 'INT',
        locationId: (attrs?.get('locationId') as LocationId | undefined) ?? null,
        timeOfDay: (attrs?.get('timeOfDay') as string | undefined) ?? '',
        status: (attrs?.get('status') as SceneStatus | undefined) ?? 'draft',
        text,
      }
    }
    case 'action':
      return { type, blockId, text, ...withMentions }
    case 'characterCue':
      return {
        type,
        blockId,
        characterId: (attrs?.get('characterId') as CharacterId | undefined) ?? null,
        text,
      }
    case 'parenthetical':
      return { type, blockId, text, ...withMentions }
    case 'dialogue':
      return { type, blockId, text, ...withMentions }
    case 'transition':
      return {
        type,
        blockId,
        kind: (attrs?.get('kind') as TransitionKind | undefined) ?? null,
        text,
      }
    case 'subtitle':
      return { type, blockId, text, ...withMentions }
    case 'note':
      return {
        type,
        blockId,
        visibility: (attrs?.get('visibility') as 'normal' | 'inline' | undefined) ?? 'normal',
        text,
        ...withMentions,
      }
  }
}

function findSceneHeadingIndex(doc: LoroDoc, episodeId: EpisodeId, sceneId: SceneId): number | undefined {
  const children = getScriptChildren(getScriptMap(doc, episodeId))
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i)
    if (child instanceof LoroMap && child.get('nodeName') === 'sceneHeading') {
      const attrs = getNodeAttrs(child)
      if (attrs.get('sceneId') === sceneId) return i
    }
  }
  return undefined
}

function findBlockNode(
  doc: LoroDoc,
  blockId: BlockId,
): { episodeId: EpisodeId; children: LoroList; index: number; node: LoroMap } | undefined {
  const episodes = doc.getMap(WORKSPACE_KEY).get('episodes') as LoroMap | undefined
  if (!episodes) return undefined
  for (const episodeId of Object.keys(episodes.toJSON()) as EpisodeId[]) {
    const children = getScriptChildren(getScriptMap(doc, episodeId))
    for (let i = 0; i < children.length; i++) {
      const child = children.get(i)
      if (child instanceof LoroMap) {
        const attrs = getNodeAttrs(child)
        if (attrs.get('blockId') === blockId) {
          return { episodeId, children, index: i, node: child }
        }
      }
    }
  }
  return undefined
}
