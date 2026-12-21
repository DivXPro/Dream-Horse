import { LoroDoc, LoroList, LoroMap, LoroText, UndoManager, VersionVector } from 'loro-crdt'
import type { ContainerID, ImportStatus, PeerID } from 'loro-crdt'
import { ChoiceRulesSchema, DEFAULT_FORMAT_CONFIG, DEFAULT_PRODUCTION_SETTINGS, INTERACTIVE_SCRIPT_ID, JumpTargetSchema, ScriptFormatConfigSchema, ProductionSettingsSchema, createId, recoveredId } from './schema.js'
import type {
  BlockId,
  CanvasCard,
  CharacterId,
  EpisodeId,
  EpisodeSnapshot,
  InlineMention,
  IntExt,
  SetId,
  ProductionSettings,
  ProductionRoll,
  ProductionRollId,
  ProductionFieldNode,
  ProductionImageNode,
  ProductionLabelNode,
  ProductionStageNode,
  ProductionTextNode,
  ProductionVideoNode,
  ProductionShot,
  ProductionShotId,
  PropId,
  Scene,
  SceneDisplay,
  SceneId,
  SceneProduction,
  ScriptBlockType,
  ScriptFormat,
  ScriptNode,
  ScriptFormatConfig,
  Shot,
  ShotId,
  TransitionKind,
  DramaId,
  DramaMedium,
  DramaSnapshot,
} from './schema.js'
import {
  getEpisodeProjection,
  getSceneProjection,
  getDramaStats,
} from './projection.js'
import type {
  EpisodeProjection,
  SceneProjection,
  DramaStats,
} from './projection.js'
import { detectDramaContentLanguage } from './language.js'
import type { DramaContentLanguage, DramaPrimaryLanguage } from './language.js'
import type { EntityDictionary } from './entity-dictionary.js'
import {
  DEFAULT_INTERACTIVE_ASPECT_RATIO,
  getInteractiveMap,
  InteractiveEdgePatchSchema,
  InteractiveAspectRatioSchema, InteractiveEdgeSchema,
  InteractiveFlowSchema,
  InteractiveJumpNodePatchSchema,
  InteractiveJumpNodeSchema,
  InteractiveNodeInputSchema,
  InteractiveNodePatchSchema,
  InteractiveNodeSchema,
  InteractiveVariableSchema,
  interactiveResultBindingKey,
  matchesNodeRef,
  nextInteractiveOrder,
  NodeRefSchema,
  projectInteractiveState,
  readInteractiveResultBindings,
  readStoredInteractivePlugin,
  seedInteractiveState,
  snapshotInteractiveState,
  writeInteractiveFields,
  writeInteractiveFlow,
  writeInteractiveNode,
  writeInteractiveResultBinding,
} from './interactive-project.js'
import type {
  InteractiveChallenge, InteractiveEdge, InteractiveEdgePatch, InteractiveFlow, InteractiveFollowUp,
  InteractiveJumpNode, InteractiveNode, InteractiveNodePatch, InteractiveProject, InteractiveResultRef,
  InteractiveVariable, NodeRef,
} from './interactive-project.js'

/**
 * The editor-specific bridge handed to the React package. Application React
 * components never receive raw Loro containers and never call this bridge
 * directly; only the Tiptap/Loro-ProseMirror integration uses it.
 */
export type EditorBinding = {
  doc: LoroDoc
  containerId: ContainerID
}

const DRAMA_KEY = 'drama'

function writeCanvasCard(cards: LoroMap, card: CanvasCard) {
  const fields = cards.ensureMergeableMap(card.id)
  writeCanvasFields(fields, card)
}

function writeCanvasFields(fields: LoroMap, patch: Partial<CanvasCard>) {
  for (const key of Object.keys(patch) as (keyof CanvasCard)[]) {
    const value = patch[key]
    if (value === undefined) fields.delete(key)
    else fields.set(key, value)
  }
}
const ROOT_NODE_NAME = 'script'
const SEED_ORIGIN = 'sys:seed'
const INTERACTIVE_EDIT_ORIGIN = 'interactive-flow'

type EpisodeMeta = {
  episodeId: string
  title: string
  order?: number
}

type SceneHeadingInput = {
  episodeId: EpisodeId
  afterSceneId: SceneId | undefined
  heading: { intExt: IntExt; timeOfDay: string; text?: string; setId?: SetId | null }
}

function readSceneSetId(attrs: LoroMap): SetId | null {
  return (attrs.get('setId') as SetId | undefined)
    ?? (attrs.get('locationId') as SetId | undefined)
    ?? null
}

function writeSceneSetId(attrs: LoroMap, setId: SetId | null): void {
  if (setId === null) {
    attrs.delete('setId')
    attrs.delete('locationId')
    return
  }
  attrs.set('setId', setId)
  // Keep the historical Loro key in sync for collaborators on an older build.
  attrs.set('locationId', setId)
}

/**
 * Recorded by `restoreDrama` when a stored update cannot be applied, or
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
  return doc.getMap(DRAMA_KEY).ensureMergeableMap('shots')
}

/** The shared cross-peer map of all production shots, keyed by ProductionShotId. */
function getProductionShotsMap(doc: LoroDoc): LoroMap {
  return doc.getMap(DRAMA_KEY).ensureMergeableMap('productionShots')
}

type ShotStageReferencePatch = {
  stageReferenceAssetId?: string | null
  openingImageSource?: ProductionShot['openingImageSource']
}

function projectShotStageReference<T extends Shot | ProductionShot>(doc: LoroDoc, shot: T): T {
  const refs = doc.getMap(DRAMA_KEY).get('shotStageReferences')
  const fields = refs instanceof LoroMap ? refs.get(shot.id) : undefined
  if (!(fields instanceof LoroMap)) return { ...shot }
  const assetId = fields.get('stageReferenceAssetId')
  const source = fields.get('openingImageSource')
  const projected = { ...shot }
  if (assetId === null) delete projected.stageReferenceAssetId
  else if (typeof assetId === 'string') projected.stageReferenceAssetId = assetId
  if (source === 'rendered' || source === 'stage') {
    Object.assign(projected, { openingImageSource: projected.stageReferenceAssetId ? source : 'rendered' })
  }
  return projected
}

function deleteShotStageReference(doc: LoroDoc, shotId: ShotId | ProductionShotId): void {
  const refs = doc.getMap(DRAMA_KEY).get('shotStageReferences')
  if (refs instanceof LoroMap) refs.delete(shotId)
}

/** The shared cross-peer map of all production rolls, keyed by ProductionRollId. */
function getProductionRollsMap(doc: LoroDoc): LoroMap {
  return doc.getMap(DRAMA_KEY).ensureMergeableMap('productionRolls')
}

function readProductionRollOrder(doc: LoroDoc, roll: ProductionRoll): number {
  const orders = doc.getMap(DRAMA_KEY).get('productionRollOrder')
  const order = orders instanceof LoroMap ? orders.get(roll.id) : undefined
  return typeof order === 'number' ? order : roll.order
}

function writeProductionRollOrder(doc: LoroDoc, rollId: ProductionRollId, order: number): void {
  doc.getMap(DRAMA_KEY).ensureMergeableMap('productionRollOrder').set(rollId, order)
}

function deleteProductionRollOrder(doc: LoroDoc, rollId: string): void {
  const orders = doc.getMap(DRAMA_KEY).get('productionRollOrder')
  if (orders instanceof LoroMap) orders.delete(rollId)
}

function moveShotInOrder<Item extends { id: string }>(
  siblings: Item[],
  shotId: string,
  targetShotId: string,
  edge: 'before' | 'after',
): { moved: boolean; order: number } | undefined {
  if (shotId === targetShotId) return undefined
  const sourceIndex = siblings.findIndex(({ id }) => id === shotId)
  const targetIndex = siblings.findIndex(({ id }) => id === targetShotId)
  if (sourceIndex === -1 || targetIndex === -1) return undefined
  const order = targetIndex + (edge === 'after' ? 1 : 0) - (sourceIndex < targetIndex ? 1 : 0)
  if (order === sourceIndex) return { moved: false, order }
  const [shot] = siblings.splice(sourceIndex, 1)
  siblings.splice(order, 0, shot!)
  return { moved: true, order }
}

// Keep node collections outside the roll's LWW value so concurrent edits merge by node ID.
const productionNodeMaps = {
  image: 'productionImageNodes',
  text: 'productionTextNodes',
  label: 'productionLabelNodes',
  field: 'productionFieldNodes',
  stage: 'productionStageNodes',
  video: 'productionVideoNodes',
}

function readProductionNodes<T extends { id: string; createdAt: number }>(
  doc: LoroDoc, mapName: string, rollId: ProductionRollId,
): T[] | undefined {
  const map = doc.getMap(DRAMA_KEY).get(mapName)
  const keyed = map instanceof LoroMap && map.get(rollId)
  if (!(keyed instanceof LoroMap)) return undefined
  return Object.values(keyed.toJSON() as Record<string, T>).sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  )
}

function normalizeProductionNodeId(nodeId: string): string {
  return nodeId.startsWith('location:') ? `set:${nodeId.slice('location:'.length)}` : nodeId
}

function normalizeProductionNodeIds(nodeIds: string[] | undefined): string[] | undefined {
  return nodeIds?.map(normalizeProductionNodeId)
}

function normalizeProductionNodePositions(
  nodePositions: ProductionRoll['nodePositions'],
): ProductionRoll['nodePositions'] {
  if (!nodePositions) return nodePositions
  return Object.fromEntries(
    Object.entries(nodePositions).map(([nodeId, position]) => [normalizeProductionNodeId(nodeId), position]),
  )
}

function projectProductionRoll(doc: LoroDoc, raw: ProductionRoll): ProductionRoll {
  const value: Record<string, unknown> = { ...raw }
  delete value['keyframeMode']
  delete value['continuity']
  if (value['nodePositions'] !== undefined) {
    value['nodePositions'] = normalizeProductionNodePositions(raw.nodePositions)
  }
  for (const field of ['hiddenNodeIds', 'addedNodeIds', 'shootReferenceNodeIds', 'shootExcludedNodeIds'] as const) {
    if (value[field] !== undefined) value[field] = normalizeProductionNodeIds(raw[field])
  }
  const imageNodes = readProductionNodes<ProductionImageNode>(doc, productionNodeMaps.image, raw.id)
  const textNodes = readProductionNodes<ProductionTextNode>(doc, productionNodeMaps.text, raw.id)
  const labelNodes = readProductionNodes<ProductionLabelNode>(doc, productionNodeMaps.label, raw.id)
  const fieldNodes = readProductionNodes<ProductionFieldNode>(doc, productionNodeMaps.field, raw.id)
  const stageNodes = readProductionNodes<ProductionStageNode>(doc, productionNodeMaps.stage, raw.id)
  const videoNodes = readProductionNodes<ProductionVideoNode>(doc, productionNodeMaps.video, raw.id)
  return {
    ...(value as ProductionRoll),
    order: readProductionRollOrder(doc, raw),
    ...(imageNodes !== undefined ? { imageNodes } : {}),
    ...(textNodes !== undefined ? { textNodes } : {}),
    ...(labelNodes !== undefined ? { labelNodes } : {}),
    ...(fieldNodes !== undefined ? { fieldNodes } : {}),
    ...(stageNodes !== undefined ? { stageNodes } : {}),
    ...(videoNodes !== undefined ? { videoNodes } : {}),
  }
}

function writeKeyedNodeCollection<T extends { id: string }>(
  doc: LoroDoc,
  rollId: string,
  mapName: string,
  nextNodes: T[] | undefined,
  previousNodes: T[] | undefined,
): void {
  const keyedMap = doc.getMap(DRAMA_KEY).get(mapName)
  const hasKeyedCollection = keyedMap instanceof LoroMap && keyedMap.get(rollId) instanceof LoroMap
  if (nextNodes === undefined) {
    // Omitted means "metadata-only update": preserve keyed nodes. Migrate an
    // embedded legacy array only when no keyed container exists yet.
    if (hasKeyedCollection || previousNodes === undefined) return
  }
  const next = nextNodes ?? previousNodes ?? []
  const keyed = doc.getMap(DRAMA_KEY).ensureMergeableMap(mapName).ensureMergeableMap(rollId)
  const current = keyed.toJSON() as Record<string, T>
  const nextById = new Map(next.map((node) => [node.id, node]))
  for (const nodeId of Object.keys(current)) {
    if (!nextById.has(nodeId)) keyed.delete(nodeId)
  }
  for (const [nodeId, node] of nextById) {
    if (JSON.stringify(current[nodeId]) !== JSON.stringify(node)) {
      keyed.set(nodeId, { ...node } as never)
    }
  }
}

function writeProductionRoll(doc: LoroDoc, roll: ProductionRoll): void {
  const { imageNodes, textNodes, labelNodes, fieldNodes, stageNodes, videoNodes, ...rollValue } = roll
  const rolls = getProductionRollsMap(doc)
  const previous = rolls.get(roll.id) as ProductionRoll | undefined
  if (previous && readProductionRollOrder(doc, previous) !== roll.order) {
    writeProductionRollOrder(doc, roll.id, roll.order)
  }
  rolls.set(roll.id, { ...rollValue, order: previous?.order ?? roll.order })

  writeKeyedNodeCollection(doc, roll.id, productionNodeMaps.image, imageNodes, previous?.imageNodes)
  writeKeyedNodeCollection(doc, roll.id, productionNodeMaps.text, textNodes, previous?.textNodes)
  writeKeyedNodeCollection(doc, roll.id, productionNodeMaps.label, labelNodes, previous?.labelNodes)
  writeKeyedNodeCollection(doc, roll.id, productionNodeMaps.field, fieldNodes, previous?.fieldNodes)
  writeKeyedNodeCollection(doc, roll.id, productionNodeMaps.stage, stageNodes, previous?.stageNodes)
  writeKeyedNodeCollection(doc, roll.id, productionNodeMaps.video, videoNodes, previous?.videoNodes)
}

function deleteProductionNodes(doc: LoroDoc, rollId: string): void {
  const drama = doc.getMap(DRAMA_KEY)
  for (const mapName of Object.values(productionNodeMaps)) {
    const map = drama.get(mapName)
    if (map instanceof LoroMap) map.delete(rollId)
  }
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
  // atom LoroMaps (character/prop mentions); the plain text is the
  // concatenation of the runs — atoms contribute no characters.
  let text = ''
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i)
    if (child instanceof LoroText) text += child.toString()
  }
  return text
}

/** Inline character/prop mentions of a block, with offsets into its plain text. */
function getNodeMentions(node: LoroMap): InlineMention[] {
  const children = node.get('children') as LoroList | undefined
  if (!children) return []
  const mentions: InlineMention[] = []
  let textLength = 0
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i)
    if (child instanceof LoroText) {
      textLength += child.length
    } else if (child instanceof LoroMap) {
      const attrs = child.get('attributes') as LoroMap | undefined
      if (child.get('nodeName') === 'characterMention') {
        const characterId = attrs?.get('characterId') as CharacterId | undefined
        if (characterId) mentions.push({ characterId, index: textLength })
      } else if (child.get('nodeName') === 'propMention') {
        const propId = attrs?.get('propId') as PropId | undefined
        const name = attrs?.get('name')
        if (propId && typeof name === 'string') mentions.push({ propId, name, index: textLength })
      }
    }
  }
  return mentions
}

/**
 * Write a block's whole plain text.
 *
 * A block without mentions holds a single `LoroText` run, which is rewritten in
 * place so concurrent edits inside it survive. A block with mentions holds
 * `[run, atom, run, …]`: replacing only run 0 would leave the trailing runs
 * behind, so the block would read back as `newText + oldTail` with the atoms
 * stranded past the end. A whole-text write carries no mention offsets either,
 * so for those blocks the content is rebuilt as one clean run — text integrity
 * over mention preservation: the atoms are dropped, never kept at stale offsets.
 */
function setNodeText(node: LoroMap, text: string): void {
  const children = node.get('children') as LoroList | undefined
  if (children && children.length > 0) {
    const first = children.get(0)
    if (children.length === 1 && first instanceof LoroText) {
      if (first.toString() !== text) {
        first.delete(0, first.length)
        first.insert(0, text)
      }
      return
    }
    children.delete(0, children.length)
  }
  const target = children ?? node.getOrCreateContainer('children', new LoroList())
  const textContainer = target.insertContainer(0, new LoroText()).getAttached()!
  textContainer.insert(0, text)
}

function isInteractiveEdgeFrom(edge: LoroMap, ref: NodeRef): boolean {
  const from = edge.get('from') as NodeRef | undefined
  return from !== undefined && matchesNodeRef(from, ref)
}

// ─── Drama session ──────────────────────────────────────────────────────

/**
 * Owns one Loro `ProjectDramaDoc` per project. Exposes domain commands
 * (via `commands.ts`), read-only selectors, subscriptions and the update
 * boundary. No raw Loro container leaks into the React UI.
 */
export class DramaSession {
  readonly dramaId: DramaId
  readonly interactiveHistory: Pick<UndoManager, 'canUndo' | 'canRedo' | 'undo' | 'redo'>
  /** Warnings raised by `restoreDrama` when stored updates were skipped. */
  restoreWarnings: RestoreWarning[] = []

  private readonly doc: LoroDoc
  private readonly pendingEnds = new Map<PeerID, number>()
  private readonly undoManager: UndoManager
  private recordingInteractiveEdit = false
  private readonly listeners = new Set<() => void>()
  private readonly sceneDisplays = new Map<SceneId, SceneDisplay | undefined>()
  private sceneDisplayFrontiers: ReturnType<LoroDoc['frontiers']> = []
  private language: DramaPrimaryLanguage | undefined

  constructor(
    snapshot?: DramaSnapshot,
    dramaId?: DramaId,
    primaryLanguage?: DramaPrimaryLanguage,
  ) {
    this.dramaId = (dramaId ?? snapshot?.dramaId ?? 'local') as DramaId
    this.language = primaryLanguage
    this.doc = new LoroDoc()
    if (snapshot) {
      const peerId = this.doc.peerIdStr
      this.doc.setPeerId(SEED_PEER)
      this.seed(snapshot)
      this.doc.setPeerId(peerId)
    }
    this.undoManager = new UndoManager(this.doc, { mergeInterval: 0 })
    // Never record seeding or remote import commits in the undo stack.
    this.undoManager.addExcludeOriginPrefix('sys:')
    this.undoManager.addExcludeOriginPrefix(INTERACTIVE_EDIT_ORIGIN)
    this.undoManager.addExcludeOriginPrefix('undo')
    this.interactiveHistory = new UndoManager(this.doc, {
      mergeInterval: 0,
      excludeOriginPrefixes: ['local', 'sys:', 'loroSyncPlugin', 'undo'],
    })
    this.doc.subscribe(() => this.notifyListeners())
  }

  get primaryLanguage(): DramaPrimaryLanguage | undefined {
    return this.language
  }

  setPrimaryLanguage(language: DramaPrimaryLanguage): void {
    if (this.language === language) return
    this.language = language
    this.notifyListeners()
  }

  // ── lifecycle ──────────────────────────────────────────────────────────

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) listener()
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

  get hasPendingUpdates(): boolean {
    return this.pendingEnds.size > 0
  }

  private trackPendingUpdates({ pending, success }: ImportStatus): void {
    for (const [peer, { end }] of pending ?? []) {
      this.pendingEnds.set(peer, Math.max(end, this.pendingEnds.get(peer) ?? 0))
    }
    for (const [peer, { end }] of success) {
      if (end >= (this.pendingEnds.get(peer) ?? Infinity)) this.pendingEnds.delete(peer)
    }
  }

  importUpdate(update: Uint8Array, options?: { repair: boolean }): string[] {
    this.trackPendingUpdates(this.doc.import(update))
    if (options?.repair === false) return []
    return this.repairMissingSceneHeadingIds()
  }

  importBatch(updates: Uint8Array[]): string[] {
    this.trackPendingUpdates(this.doc.importBatch(updates))
    return this.repairMissingSceneHeadingIds()
  }

  /**
   * 同步/恢复导入的数据可能携带历史坏块(某个写入路径曾产出缺稳定 id 的
   * sceneHeading;坏块活在 CRDT 历史里,改不掉、会随同步继续分发)。导入后
   * 自愈:只补缺失字段——已有 sceneId 必须原样保留,重铸会让挂在它下面的
   * shots/制片数据变孤儿。返回每条修复的人类可读记录,供恢复流程留痕。
   */
  repairMissingSceneHeadingIds(): string[] {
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
        if (missing.includes('blockId')) target.set('blockId', recoveredId('block', child.id))
        if (missing.includes('sceneId')) target.set('sceneId', recoveredId('scene', child.id))
        notes.push(
          `第 ${i + 1} 块(${episodeId})sceneHeading 缺 ${missing.join(' 与 ')},已补发新 id`,
        )
      }
    }
    return notes
  }

  exportSnapshot(): DramaSnapshot {
    const drama = this.doc.getMap(DRAMA_KEY)
    const episodesRecord: Record<string, EpisodeSnapshot> = {}
    const episodesMeta = drama.get('episodes') as LoroMap | undefined
    if (episodesMeta) {
      const episodeJson = episodesMeta.toJSON() as Record<string, EpisodeMeta>
      for (const [episodeId, meta] of Object.entries(episodeJson)) {
        const script = getScriptMap(this.doc, episodeId as EpisodeId)
        episodesRecord[episodeId] = {
          episodeId: meta.episodeId,
          title: meta.title,
          ...(meta.order !== undefined ? { order: meta.order } : {}),
          // 导出即持久化的第一步:严格校验,sceneHeading 缺稳定 id 当场炸,
          // 而不是把坏块静默固化进快照、留给下次启动的 zod 校验爆炸。
          blocks: decodeScriptTree(script, true),
        }
      }
    }

    const shotsRaw = this.doc.getMap(DRAMA_KEY).get('shots') as LoroMap | undefined
    const shotsRecord = shotsRaw
      ? Object.fromEntries(Object.entries(shotsRaw.toJSON() as Record<string, Shot>)
        .map(([id, shot]) => [id, projectShotStageReference(this.doc, shot)]))
      : undefined
    const storyboardSketchByScene = (drama.get('storyboardSketchByScene') as LoroMap | undefined)
      ?.toJSON() as DramaSnapshot['storyboardSketchByScene']

    const productionShotsRaw = drama.get('productionShots') as LoroMap | undefined
    const productionShotsRecord = productionShotsRaw
      ? Object.fromEntries(Object.entries(productionShotsRaw.toJSON() as Record<string, ProductionShot>)
        .map(([id, shot]) => [id, projectShotStageReference(this.doc, shot)]))
      : undefined

    const productionRollsRaw = drama.get('productionRolls') as LoroMap | undefined
    const productionRollsRecord = productionRollsRaw
      ? Object.fromEntries(
          Object.entries(productionRollsRaw.toJSON() as Record<string, ProductionRoll>).map(
            ([rollId, roll]) => [rollId, projectProductionRoll(this.doc, roll)],
          ),
        )
      : undefined

    const productionRaw = drama.get('production') as LoroMap | undefined
    const productionRecord = productionRaw
      ? Object.fromEntries(
          Object.entries(productionRaw.toJSON() as Record<string, SceneProduction>).map(
            ([sceneId, production]) => [
              sceneId,
              production.nodePositions === undefined
                ? production
                : { ...production, nodePositions: normalizeProductionNodePositions(production.nodePositions) },
            ],
          ),
        )
      : undefined

    const interactiveMap = this.getInteractiveProjectMap()
    const interactiveProject = interactiveMap && snapshotInteractiveState(interactiveMap)
    const canvasCards = this.getCanvasCards()
    return {
      dramaId: this.dramaId,
      ...(Object.keys(canvasCards).length ? { canvasCards } : {}),
      episodes: episodesRecord,
      ...(shotsRecord && Object.keys(shotsRecord).length > 0 ? { shots: shotsRecord } : {}),
      ...(storyboardSketchByScene && Object.keys(storyboardSketchByScene).length > 0
        ? { storyboardSketchByScene }
        : {}),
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
      ...(interactiveProject ? { interactiveProject } : {}),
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

  recordInteractiveEdit<Value>(edit: () => Value): Value {
    const previous = this.recordingInteractiveEdit
    this.recordingInteractiveEdit = true
    try {
      return edit()
    } finally {
      this.recordingInteractiveEdit = previous
    }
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
      let order = 0
      for (const child of scriptNodesInOrder(script)) {
        if (child.get('nodeName') !== 'sceneHeading') continue
        const attrs = getNodeAttrs(child)
        if (attrs.get('sceneId') === sceneId) {
          return {
            id: sceneId,
            episodeId,
            headingBlockId: attrs.get('blockId') as BlockId,
            setId: readSceneSetId(attrs),
            order,
            omitted: readSceneOmitted(attrs),
          }
        }
        order += 1
      }
    }
    return undefined
  }

  getSceneDisplay(sceneId: SceneId): SceneDisplay | undefined {
    const frontiers = this.doc.frontiers()
    const previous = this.sceneDisplayFrontiers
    if (frontiers.length !== previous.length || frontiers.some(({ peer, counter }, index) =>
      peer !== previous[index]?.peer || counter !== previous[index]?.counter
    )) {
      this.sceneDisplays.clear()
      this.sceneDisplayFrontiers = frontiers
    }

    if (!this.sceneDisplays.has(sceneId)) {
      this.sceneDisplays.set(sceneId, this.readSceneDisplay(sceneId))
    }
    const display = this.sceneDisplays.get(sceneId)
    return display ? { ...display } : undefined
  }

  private readSceneDisplay(sceneId: SceneId): SceneDisplay | undefined {
    for (const episodeId of this.getEpisodeIds()) {
      const script = getScriptMap(this.doc, episodeId)
      let order = 0
      for (const child of scriptNodesInOrder(script)) {
        if (child.get('nodeName') !== 'sceneHeading') continue
        const attrs = getNodeAttrs(child)
        if (attrs.get('sceneId') === sceneId) {
          return {
            id: sceneId,
            episodeId,
            headingBlockId: attrs.get('blockId') as BlockId,
            setId: readSceneSetId(attrs),
            order,
            omitted: readSceneOmitted(attrs),
            headingText: getNodeText(child),
          }
        }
        order += 1
      }
    }
    return undefined
  }

  getCanvasCards(): Record<string, CanvasCard> {
    const cards = this.doc.getMap(DRAMA_KEY).get('canvasCards') as LoroMap | undefined
    return (cards?.toJSON() ?? {}) as Record<string, CanvasCard>
  }

  addCanvasCard(card: CanvasCard): void {
    this.transaction(() => {
      writeCanvasCard(this.doc.getMap(DRAMA_KEY).ensureMergeableMap('canvasCards'), card)
    }, 'addCanvasCard')
  }

  updateCanvasCards(changes: (Pick<CanvasCard, 'id'> & Partial<CanvasCard>)[], removed: string[], origin: 'local' | 'sys:canvas'): void {
    this.transaction(() => {
      const cards = this.doc.getMap(DRAMA_KEY).ensureMergeableMap('canvasCards')
      for (const id of removed) cards.delete(id)
      for (const { id, ...patch } of changes) {
        const fields = cards.get(id)
        if (!(fields instanceof LoroMap)) continue
        writeCanvasFields(fields, patch)
      }
    }, 'updateCanvasCards', origin)
  }

  getInteractiveProject(): InteractiveProject | undefined {
    const map = this.getInteractiveProjectMap()
    return map && projectInteractiveState(map)
  }

  addInteractiveFlow(name: string): InteractiveFlow {
    const project = this.getInteractiveProjectMap()
    if (!project) throw new Error('interactive project not found')
    const flow = InteractiveFlowSchema.parse({ id: createId('flow'), name, variables: [], nodes: [], edges: [] })
    const order = nextInteractiveOrder(getInteractiveMap(project, 'flows'))
    this.transaction(() => writeInteractiveFlow(project.ensureMergeableMap('flows'), flow, order), 'addInteractiveFlow')
    return flow
  }

  getInteractiveAspectRatio(): InteractiveProject['aspectRatio'] {
    const project = this.getInteractiveProjectMap()
    if (!project) return undefined
    const ratio = InteractiveAspectRatioSchema.safeParse(project.get('aspectRatio'))
    return ratio.success ? ratio.data : DEFAULT_INTERACTIVE_ASPECT_RATIO
  }

  updateInteractiveOutline(outline: string): void {
    const project = this.getInteractiveProjectMap()
    if (!project) throw new Error('interactive project not found')
    const previous = project.get('outline')
    if (previous instanceof LoroText && previous.toString() === outline) return
    this.transaction(() => {
      const text = previous instanceof LoroText ? previous : project.setContainer('outline', new LoroText())
      text.update(outline)
    }, 'updateInteractiveOutline')
  }

  updateInteractiveFlow(flowId: string, { name }: { name: string }): void {
    const flow = this.getInteractiveFlowMap(flowId)
    if (!flow) throw new Error(`interactive flow ${flowId} not found`)
    if (flow.get('name') === name) return
    this.transaction(() => flow.set('name', name), 'updateInteractiveFlow')
  }

  removeInteractiveFlow(flowId: string): boolean {
    const project = this.getInteractiveProjectMap()
    const flowMap = getInteractiveMap(project, 'flows')
    if (!project || !flowMap) return false
    const { entry, outline, flows } = projectInteractiveState(project)
    const removed = flows.find(({ id }) => id === flowId)
    if (!removed) return false
    const remaining = flows.filter(({ id }) => id !== flowId)
    const remainingScenes = new Set(remaining.flatMap(({ nodes }) => nodes.flatMap(({ sceneId }) =>
      sceneId === undefined ? [] : [sceneId])))
    const sceneIds = removed.nodes.flatMap(({ sceneId }) =>
      sceneId === undefined || remainingScenes.has(sceneId) ? [] : [sceneId])
    const sceneDeletion = this.planSceneDataDeletion(sceneIds)
    const removedJumps = new Map(remaining.map((flow) => [
      flow.id,
      new Set(flow.nodes.filter(({ jumpTarget }) => jumpTarget?.flowId === flowId).map(({ id }) => id)),
    ]))
    const isRemoved = (ref: NodeRef) => ref.flowId === flowId || removedJumps.get(ref.flowId)?.has(ref.nodeId)

    this.transaction(() => {
      if (outline !== undefined && project.get('outline') === undefined) {
        project.setContainer('outline', new LoroText()).update(outline)
      }
      flowMap.delete(flowId)
      if (entry && isRemoved(entry)) project.delete('entry')
      for (const flow of remaining) {
        const stored = getInteractiveMap(flowMap, flow.id)!
        const nodes = getInteractiveMap(stored, 'nodes')
        for (const nodeId of removedJumps.get(flow.id) ?? []) nodes?.delete(nodeId)
        for (const edge of flow.edges) {
          if (isRemoved(edge.from) || isRemoved(edge.to)) this.deleteInteractiveEdge(stored, edge.id)
        }
      }
      for (const sceneId of sceneIds) this.deleteInteractiveScene(sceneId)
      sceneDeletion?.apply()
    }, 'removeInteractiveFlow')
    return true
  }

  addInteractiveNode(flowId: string, input: Pick<InteractiveNode, 'name' | 'x' | 'y'>): InteractiveNode {
    const flow = this.getInteractiveFlowMap(flowId)
    if (!flow) throw new Error(`interactive flow ${flowId} not found`)
    if (!this.getEpisodeIds().includes(INTERACTIVE_SCRIPT_ID)) throw new Error('interactive screenplay not found')
    const fields = InteractiveNodeInputSchema.parse(input)
    const id = createId('node')
    const order = nextInteractiveOrder(getInteractiveMap(flow, 'nodes'))
    let node!: InteractiveNode
    this.transaction(() => {
      const { sceneId } = this.writeSceneHeading({
        episodeId: INTERACTIVE_SCRIPT_ID,
        afterSceneId: undefined,
        heading: { intExt: 'INT', timeOfDay: '' },
      }, true)
      this.insertContentBlocks({
        episodeId: INTERACTIVE_SCRIPT_ID,
        sceneId,
        afterBlockId: undefined,
        nodes: [{ type: 'action', blockId: createId('block'), text: '' }],
      })
      node = {
        ...fields, id, sceneId, media: { kind: 'video' },
        interactionTemplate: 'choice', choiceWindow: { openAtMs: 1000 },
      }
      writeInteractiveNode(flow.ensureMergeableMap('nodes'), node, order)
    }, 'addInteractiveNode')
    return node
  }

  updateInteractiveNode(ref: NodeRef, patch: InteractiveNodePatch): void {
    const node = this.getInteractiveNodeMap(ref)
    if (!node) return
    const isJump = node.get('jumpTarget') !== undefined
    const changes = isJump ? InteractiveJumpNodePatchSchema.parse(patch) : InteractiveNodePatchSchema.parse(patch)
    if (!isJump) {
      const { interactionPlugin, ...fields } = node.toJSON()
      InteractiveNodeSchema.parse({
        ...fields,
        ...(typeof interactionPlugin === 'string' && { interactionPlugin: readStoredInteractivePlugin(interactionPlugin) }),
        ...changes,
      })
    }
    this.transaction(() => {
      this.writeInteractiveGraphFields(this.getInteractiveFlowMap(ref.flowId)!, node, ref, changes)
    }, 'updateInteractiveNode')
  }

  moveInteractiveNodes(flowId: string, positions: readonly { id: string; x: number; y: number }[]): void {
    const nodes = getInteractiveMap(this.getInteractiveFlowMap(flowId), 'nodes')
    const moves = positions.flatMap(({ id, x, y }) => {
      const node = getInteractiveMap(nodes, id)
      if (!node || (node.get('x') === x && node.get('y') === y)) return []
      return [{ node, changes: InteractiveNodePatchSchema.parse({ x, y }) }]
    })
    if (!moves.length) return
    this.transaction(() => {
      for (const { node, changes } of moves) writeInteractiveFields(node, changes)
    }, 'moveInteractiveNodes')
  }

  addInteractiveJumpNode(flowId: string, input: Pick<InteractiveJumpNode, 'jumpTarget' | 'x' | 'y'>): InteractiveJumpNode {
    const flow = this.getInteractiveFlowMap(flowId)
    if (!flow) throw new Error(`interactive flow ${flowId} not found`)
    const target = this.requireInteractiveJumpDestination(flowId, input.jumpTarget)
    const node = InteractiveJumpNodeSchema.parse({ ...input, id: createId('jump'), name: target.get('name') })
    const order = nextInteractiveOrder(getInteractiveMap(flow, 'nodes'))
    this.transaction(() => writeInteractiveNode(flow.ensureMergeableMap('nodes'), node, order), 'addInteractiveJumpNode')
    return node
  }

  updateInteractiveJumpTarget(ref: NodeRef, target: NodeRef): void {
    const node = this.requireInteractiveNode(ref)
    if (node.get('jumpTarget') === undefined) throw new Error('interactive node is not a cross-flow reference')
    const destination = NodeRefSchema.parse(target)
    if (matchesNodeRef(NodeRefSchema.parse(node.get('jumpTarget')), destination)) return
    const scene = this.requireInteractiveJumpDestination(ref.flowId, destination)
    this.transaction(() => {
      node.set('jumpTarget', destination)
      node.set('name', scene.get('name'))
    }, 'updateInteractiveJumpTarget')
  }

  removeInteractiveNode(ref: NodeRef): void {
    const project = this.getInteractiveProjectMap()
    const nodes = getInteractiveMap(this.getInteractiveFlowMap(ref.flowId), 'nodes')
    const node = getInteractiveMap(nodes, ref.nodeId)
    if (!project || !nodes || !node) return
    const sceneId = node.get('sceneId') as SceneId | undefined
    const sceneDeletion = sceneId === undefined ? undefined : this.planSceneDataDeletion([sceneId])
    const { entry, flows } = projectInteractiveState(project)
    this.transaction(() => {
      nodes.delete(ref.nodeId)
      if (entry && matchesNodeRef(entry, ref)) project.delete('entry')
      for (const flow of flows) {
        const stored = this.getInteractiveFlowMap(flow.id)!
        for (const edge of flow.edges) {
          if (matchesNodeRef(edge.from, ref) || matchesNodeRef(edge.to, ref)) this.deleteInteractiveEdge(stored, edge.id)
        }
      }
      if (sceneId !== undefined) this.deleteInteractiveScene(sceneId)
      sceneDeletion?.apply()
    }, 'removeInteractiveNode')
  }

  setInteractiveEntry(ref: NodeRef): void {
    const entry = NodeRefSchema.parse(ref)
    this.requireInteractiveSceneNode(entry)
    const project = this.getInteractiveProjectMap()!
    this.transaction(() => project.set('entry', entry), 'setInteractiveEntry')
  }

  upsertInteractiveEdge(edge: InteractiveEdge): void {
    const value = InteractiveEdgeSchema.parse(edge)
    this.requireInteractiveSceneNode(value.from)
    this.requireInteractiveNode(value.to)
    const flow = this.getInteractiveFlowMap(value.from.flowId)!
    this.transaction(() => this.writeInteractiveEdge(flow, value), 'upsertInteractiveEdge')
  }

  updateInteractiveEdge(flowId: string, edgeId: string, patch: InteractiveEdgePatch): void {
    const flow = this.getInteractiveFlowMap(flowId)
    const edge = getInteractiveMap(getInteractiveMap(flow, 'edges'), edgeId)
    if (!flow || !edge) throw new Error(`interactive edge ${edgeId} not found`)
    const changes = InteractiveEdgePatchSchema.parse(patch)
    const { from, to } = InteractiveEdgeSchema.parse({ ...edge.toJSON(), ...changes })
    this.requireInteractiveNode(to)
    this.transaction(() => this.writeInteractiveGraphFields(flow, edge, from, changes), 'updateInteractiveEdge')
  }

  removeInteractiveEdge(flowId: string, edgeId: string): void {
    const flow = this.getInteractiveFlowMap(flowId)
    if (!flow || !getInteractiveMap(getInteractiveMap(flow, 'edges'), edgeId)) return
    this.transaction(() => this.deleteInteractiveEdge(flow, edgeId), 'removeInteractiveEdge')
  }

  setInteractiveResultTarget(ref: NodeRef, result: InteractiveResultRef, target: NodeRef | undefined): string | undefined {
    const source = this.requireInteractiveSceneNode(ref)
    const flow = this.getInteractiveFlowMap(ref.flowId)!
    const edges = getInteractiveMap(flow, 'edges')
    const { owner, label } = this.requireInteractiveResultOwner(ref, result, source, edges)
    const key = interactiveResultBindingKey(result)
    const edgeId = readInteractiveResultBindings(owner)?.get(key) as string | undefined
    const stored = edgeId === undefined ? undefined : getInteractiveMap(edges, edgeId)
    const route = stored?.get('kind') === 'result' && isInteractiveEdgeFrom(stored, ref) ? stored : undefined

    if (target === undefined) {
      if (edgeId === undefined) return
      this.transaction(() => {
        if (route) this.deleteInteractiveEdge(flow, edgeId)
        else writeInteractiveResultBinding(owner, key, undefined)
      }, 'setInteractiveResultTarget')
      return
    }

    const to = NodeRefSchema.parse(target)
    this.requireInteractiveNode(to)
    if (route && edgeId !== undefined) {
      if (!matchesNodeRef(route.get('to') as NodeRef, to)) {
        this.transaction(() => route.set('to', to), 'setInteractiveResultTarget')
      }
      return edgeId
    }

    const identity = JSON.stringify([ref.flowId, ref.nodeId, result.kind === 'response' ? result.edgeId : null, key])
    const stableId = recoveredId('result', identity)
    const id = edges?.get(stableId) === undefined ? stableId : createId('result')
    const order = (edges?.values() as LoroMap[] | undefined)?.reduce((latest, edge) =>
      isInteractiveEdgeFrom(edge, ref) ? Math.max(latest, edge.get('order') as number) : latest, -1) ?? -1
    const edge = InteractiveEdgeSchema.parse({ id, from: ref, to, kind: 'result', label, order: order + 1 })
    this.transaction(() => {
      this.writeInteractiveEdge(flow, edge)
      writeInteractiveResultBinding(owner, key, id)
    }, 'setInteractiveResultTarget')
    return id
  }

  reorderInteractiveEdges(ref: NodeRef, edgeIds: string[]): void {
    this.requireInteractiveNode(ref)
    const edges = getInteractiveMap(this.getInteractiveFlowMap(ref.flowId), 'edges')
    const stored = edges?.toJSON() as Record<string, InteractiveEdge> | undefined
    const outgoing = Object.values(stored ?? {}).filter((edge) => matchesNodeRef(edge.from, ref))
    const requested = new Set(edgeIds)
    if (requested.size !== edgeIds.length || outgoing.length !== edgeIds.length ||
        outgoing.some(({ id }) => !requested.has(id))) {
      throw new Error('edgeIds must contain each outgoing edge exactly once')
    }
    this.transaction(() => {
      edgeIds.forEach((id, order) => getInteractiveMap(edges, id)!.set('order', order))
    }, 'reorderInteractiveEdges')
  }

  upsertInteractiveVariable(flowId: string | null, variable: InteractiveVariable): void {
    const scope = this.getInteractiveVariableScope(flowId)
    if (!scope) throw new Error('interactive variable scope not found')
    const value = InteractiveVariableSchema.parse(variable)
    this.transaction(() => scope.ensureMergeableMap('variables').set(value.id, value), 'upsertInteractiveVariable')
  }

  removeInteractiveVariable(flowId: string | null, id: string): void {
    const variables = getInteractiveMap(this.getInteractiveVariableScope(flowId), 'variables')
    if (!variables?.get(id)) return
    this.transaction(() => variables.delete(id), 'removeInteractiveVariable')
  }

  private getInteractiveProjectMap(): LoroMap | undefined {
    return getInteractiveMap(this.doc.getMap(DRAMA_KEY), 'interactiveProject')
  }

  private getInteractiveFlowMap(flowId: string): LoroMap | undefined {
    return getInteractiveMap(getInteractiveMap(this.getInteractiveProjectMap(), 'flows'), flowId)
  }

  private getInteractiveNodeMap(ref: NodeRef): LoroMap | undefined {
    return getInteractiveMap(getInteractiveMap(this.getInteractiveFlowMap(ref.flowId), 'nodes'), ref.nodeId)
  }

  private requireInteractiveNode(ref: NodeRef): LoroMap {
    const node = this.getInteractiveNodeMap(ref)
    if (!node) throw new Error(`interactive node ${ref.flowId}/${ref.nodeId} not found`)
    return node
  }

  private requireInteractiveSceneNode(ref: NodeRef): LoroMap {
    const node = this.requireInteractiveNode(ref)
    if (node.get('jumpTarget') !== undefined) throw new Error('a screenplay scene node is required')
    return node
  }

  private requireInteractiveJumpDestination(flowId: string, target: NodeRef): LoroMap {
    if (target.flowId === flowId) throw new Error('a cross-flow reference requires a different flow')
    return this.requireInteractiveSceneNode(target)
  }

  private requireInteractiveResultOwner(
    ref: NodeRef,
    result: InteractiveResultRef,
    node: LoroMap,
    edges: LoroMap | undefined,
  ): { owner: LoroMap; label: string } {
    if (result.kind === 'response') {
      const choice = getInteractiveMap(edges, result.edgeId)
      if (!choice || choice.get('kind') !== 'choice' || !isInteractiveEdgeFrom(choice, ref)) {
        throw new Error(`interactive choice ${result.edgeId} does not belong to this node`)
      }
      const followUp = choice.get('followUp') as InteractiveFollowUp | undefined
      const option = followUp?.options.find(({ id }) => id === result.optionId)
      if (!option) throw new Error(`interactive response ${result.optionId} not found`)
      return { owner: choice, label: option.label }
    }
    const challenge = node.get('challenge') as InteractiveChallenge | undefined
    if (result.kind === 'draw') {
      const outcome = challenge?.kind === 'draw' && challenge.outcomes.find(({ id }) => id === result.outcomeId)
      if (!outcome) throw new Error(`interactive draw outcome ${result.outcomeId} not found`)
      return { owner: node, label: outcome.label }
    }
    if (result.kind === 'draw-incomplete') {
      if (challenge?.kind !== 'draw' || !challenge.allowIncomplete) throw new Error('interactive draw requires completion')
      return { owner: node, label: 'Draw incomplete' }
    }
    if (challenge?.kind !== 'unlock') throw new Error('interactive unlock challenge not found')
    return { owner: node, label: result.kind === 'unlock-success' ? 'Unlocked' : 'Locked' }
  }

  private writeInteractiveGraphFields(
    flow: LoroMap, owner: LoroMap, ref: NodeRef, fields: Parameters<typeof writeInteractiveFields>[1],
  ): void {
    const previous = readInteractiveResultBindings(owner)?.values() as string[] | undefined
    writeInteractiveFields(owner, fields)
    if (!previous?.length) return
    const current = new Set(readInteractiveResultBindings(owner)?.values())
    this.deleteInteractiveResultEdges(flow, ref, previous.filter((id) => !current.has(id)))
  }

  private writeInteractiveEdge(flow: LoroMap, edge: InteractiveEdge): void {
    const map = flow.ensureMergeableMap('edges').ensureMergeableMap(edge.id)
    const { rule, effects, onAcceptEffects, followUp } = edge
    this.writeInteractiveGraphFields(flow, map, edge.from, { ...edge, rule, effects, onAcceptEffects, followUp })
  }

  private deleteInteractiveResultEdges(flow: LoroMap, ref: NodeRef, edgeIds: readonly string[]): void {
    const edges = getInteractiveMap(flow, 'edges')
    for (const id of edgeIds) {
      const edge = getInteractiveMap(edges, id)
      if (edge?.get('kind') === 'result' && isInteractiveEdgeFrom(edge, ref)) this.deleteInteractiveEdge(flow, id)
    }
  }

  private deleteInteractiveEdge(flow: LoroMap, edgeId: string): void {
    const edges = getInteractiveMap(flow, 'edges')
    const edge = getInteractiveMap(edges, edgeId)
    if (!edges || !edge) return
    const from = edge.get('from') as NodeRef
    const kind = edge.get('kind')
    const responses = readInteractiveResultBindings(edge)?.values() as string[] | undefined
    edges.delete(edgeId)
    if (kind === 'choice' && responses) this.deleteInteractiveResultEdges(flow, from, responses)
    if (kind !== 'result') return

    const node = getInteractiveMap(getInteractiveMap(flow, 'nodes'), from.nodeId)
    const owners = (edges.values() as LoroMap[]).filter((choice) =>
      choice.get('kind') === 'choice' && isInteractiveEdgeFrom(choice, from))
    if (node) owners.push(node)
    for (const owner of owners) {
      for (const [key, binding] of readInteractiveResultBindings(owner)?.entries() ?? []) {
        if (binding === edgeId) writeInteractiveResultBinding(owner, key, undefined)
      }
    }
  }

  private getInteractiveVariableScope(flowId: string | null): LoroMap | undefined {
    return flowId === null ? this.getInteractiveProjectMap() : this.getInteractiveFlowMap(flowId)
  }

  private deleteInteractiveScene(sceneId: SceneId): void {
    const script = getScriptMap(this.doc, INTERACTIVE_SCRIPT_ID)
    const children = script.get('children')
    if (!(children instanceof LoroList)) return
    const start = findSceneHeadingIndex(this.doc, INTERACTIVE_SCRIPT_ID, sceneId)
    if (start === undefined) return
    let end = start + 1
    for (; end < children.length; end += 1) {
      const block = children.get(end)
      if (block instanceof LoroMap && block.get('nodeName') === 'sceneHeading') break
    }
    children.delete(start, end - start)
    getInteractiveMap(script, 'prependedScenes')?.delete(sceneId)
  }

  // ── scene data cleanup ──────────────────────────────────────────────────

  /**
   * Delete storyboard/production data for scenes whose heading blocks were
   * removed by ordinary editing. Script blocks are already gone; this only
   * prunes child maps. Idempotent, and does nothing when no child row matches.
   */
  deleteSceneData(sceneIds: SceneId[]): {
    shots: number
    productionShots: number
    productionRolls: number
  } {
    const deletion = this.planSceneDataDeletion(sceneIds)
    if (!deletion) return { shots: 0, productionShots: 0, productionRolls: 0 }
    this.transaction(deletion.apply, 'deleteSceneData', 'sys:scene-data')
    return deletion.counts
  }

  private planSceneDataDeletion(sceneIds: SceneId[]) {
    const ids = new Set(sceneIds)
    if (ids.size === 0) return undefined

    const drama = this.doc.getMap(DRAMA_KEY)
    const shotsMap = drama.get('shots') as LoroMap | undefined
    const productionShotsMap = drama.get('productionShots') as LoroMap | undefined
    const rollsMap = drama.get('productionRolls') as LoroMap | undefined
    const production = drama.get('production') as LoroMap | undefined
    const sketchSettings = drama.get('storyboardSketchByScene') as LoroMap | undefined
    const shots = (shotsMap?.toJSON() ?? {}) as Record<string, Shot>
    const productionShots = (productionShotsMap?.toJSON() ?? {}) as Record<string, ProductionShot>
    const rolls = (rollsMap?.toJSON() ?? {}) as Record<string, ProductionRoll>

    const shotIds = new Set<string>()
    const productionShotIds = new Set<string>()
    const rollIds = new Set<string>()

    for (const [shotId, item] of Object.entries(shots)) {
      if (ids.has(item.sceneId)) shotIds.add(shotId)
    }
    for (const [shotId, item] of Object.entries(productionShots)) {
      if (ids.has(item.sceneId)) {
        productionShotIds.add(shotId)
        if (item.rollId) rollIds.add(item.rollId)
      }
    }
    for (const [rollId, item] of Object.entries(rolls)) {
      if (ids.has(item.sceneId)) rollIds.add(rollId)
    }
    // A removed roll takes its remaining shots with it even if their sceneId
    // was already stale.
    for (const [shotId, item] of Object.entries(productionShots)) {
      if (item.rollId && rollIds.has(item.rollId)) productionShotIds.add(shotId)
    }

    const productionIds = [...ids].filter((sceneId) => production?.get(sceneId) !== undefined)
    const sketchSettingIds = [...ids].filter((sceneId) => sketchSettings?.get(sceneId) !== undefined)
    if (shotIds.size + productionShotIds.size + rollIds.size + productionIds.length + sketchSettingIds.length === 0) {
      return undefined
    }

    return {
      apply: () => {
        for (const shotId of shotIds) shotsMap?.delete(shotId)
        for (const shotId of productionShotIds) productionShotsMap?.delete(shotId)
        for (const rollId of rollIds) {
          rollsMap?.delete(rollId)
          deleteProductionRollOrder(this.doc, rollId)
          deleteProductionNodes(this.doc, rollId)
        }
        for (const sceneId of productionIds) production?.delete(sceneId)
        for (const sceneId of sketchSettingIds) sketchSettings?.delete(sceneId)
      },
      counts: {
        shots: shotIds.size,
        productionShots: productionShotIds.size,
        productionRolls: rollIds.size,
      },
    }
  }

  // ── storyboard shots ───────────────────────────────────────────────────

  isSceneStoryboardSketchEnabled(sceneId: SceneId): boolean {
    const settings = this.doc.getMap(DRAMA_KEY).get('storyboardSketchByScene') as LoroMap | undefined
    return settings?.get(sceneId) === true
  }

  setSceneStoryboardSketch(sceneId: SceneId, enabled: boolean): void {
    this.transaction(() => {
      this.doc.getMap(DRAMA_KEY).ensureMergeableMap('storyboardSketchByScene').set(sceneId, enabled)
    }, 'setSceneStoryboardSketch')
  }

  setShotStageReference(shotId: ShotId | ProductionShotId, { stageReferenceAssetId, openingImageSource }: ShotStageReferencePatch): void {
    const drama = this.doc.getMap(DRAMA_KEY)
    const shots = drama.get('shots')
    const productionShots = drama.get('productionShots')
    const production = productionShots instanceof LoroMap && productionShots.get(shotId) !== undefined
    if (!production && !(shots instanceof LoroMap && shots.get(shotId) !== undefined)) return
    this.transaction(() => {
      const fields = drama.ensureMergeableMap('shotStageReferences').ensureMergeableMap(shotId)
      if (stageReferenceAssetId !== undefined) fields.set('stageReferenceAssetId', stageReferenceAssetId)
      if (production && stageReferenceAssetId === null) fields.set('openingImageSource', 'rendered')
      else if (production && openingImageSource !== undefined) fields.set('openingImageSource', openingImageSource)
    }, 'setShotStageReference')
  }

  getShot(shotId: ShotId): Shot | undefined {
    const shots = this.doc.getMap(DRAMA_KEY).get('shots') as LoroMap | undefined
    const raw = shots?.get(shotId) as Shot | undefined
    return raw ? projectShotStageReference(this.doc, raw) : undefined
  }

  /** Shots of one scene, sorted by `order`. */
  getShotsByScene(sceneId: SceneId): Shot[] {
    const shots = this.doc.getMap(DRAMA_KEY).get('shots') as LoroMap | undefined
    const json = (shots?.toJSON() ?? {}) as Record<string, Shot>
    return Object.values(json)
      .filter((shot) => shot.sceneId === sceneId)
      .map((shot) => projectShotStageReference(this.doc, shot))
      .sort((a, b) => a.order - b.order)
  }

  /** All storyboard shots of one episode (every scene's, unsorted). */
  getShotsByEpisode(episodeId: EpisodeId): Shot[] {
    const shots = this.doc.getMap(DRAMA_KEY).get('shots') as LoroMap | undefined
    const json = (shots?.toJSON() ?? {}) as Record<string, Shot>
    return Object.values(json)
      .filter((shot) => shot.episodeId === episodeId)
      .map((shot) => projectShotStageReference(this.doc, shot))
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
      deleteShotStageReference(this.doc, shotId)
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

  moveShotRelative(
    shotId: ShotId,
    targetShotId: ShotId,
    edge: 'before' | 'after',
  ): { sceneId: SceneId; moved: boolean; order: number } | undefined {
    const shot = this.getShot(shotId)
    if (!shot) return undefined
    const { sceneId } = shot
    const siblings = this.getShotsByScene(sceneId)
    const result = moveShotInOrder(siblings, shotId, targetShotId, edge)
    if (!result) return undefined
    if (!result.moved) return { sceneId, ...result }

    this.transaction(() => {
      const map = getShotsMap(this.doc)
      siblings.forEach((sibling, index) => {
        if (sibling.order !== index) map.set(sibling.id, { ...sibling, order: index })
      })
    }, 'moveShotRelative')
    return { sceneId, ...result }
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

  // ── production rolls (制片胶片) ─────────────────────────────────────────

  getProductionRoll(rollId: ProductionRollId): ProductionRoll | undefined {
    const rolls = this.doc.getMap(DRAMA_KEY).get('productionRolls') as LoroMap | undefined
    const raw = rolls?.get(rollId) as ProductionRoll | undefined
    return raw ? projectProductionRoll(this.doc, raw) : undefined
  }

  /** Production rolls of one scene, sorted by `order`. */
  getProductionRollsByScene(sceneId: SceneId): ProductionRoll[] {
    const rolls = this.doc.getMap(DRAMA_KEY).get('productionRolls') as LoroMap | undefined
    const json = (rolls?.toJSON() ?? {}) as Record<string, ProductionRoll>
    return Object.values(json)
      .filter((roll) => roll.sceneId === sceneId)
      .map((roll) => projectProductionRoll(this.doc, roll))
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  }

  addProductionRoll(sceneId: SceneId, options?: {
    name?: string | undefined
    placement?: { targetRollId: string; edge: 'before' | 'after' } | undefined
  }): ProductionRoll | undefined {
    const scene = this.getScene(sceneId)
    if (!scene) return undefined

    const siblings = this.getProductionRollsByScene(sceneId)
    const placement = options?.placement
    let order = (siblings.at(-1)?.order ?? -1) + 1
    if (placement) {
      const targetIndex = siblings.findIndex(({ id }) => id === placement.targetRollId)
      if (targetIndex === -1) return undefined
      order = targetIndex + (placement.edge === 'after' ? 1 : 0)
    }

    const id = createId('proll') as ProductionRollId
    const shotId = createId('pshot') as ProductionShotId
    const { episodeId } = scene
    const createdAt = Date.now()
    const name = options?.name?.trim()
    const roll: ProductionRoll = { id, episodeId, sceneId, order, createdAt, ...(name ? { name } : {}) }
    const shot: ProductionShot = {
      id: shotId, episodeId, sceneId, rollId: id, order: 0, text: '', durationMs: 5000, createdAt,
    }

    this.transaction(() => {
      if (placement) {
        siblings.forEach((sibling, index) => {
          const nextOrder = index < order ? index : index + 1
          if (sibling.order !== nextOrder) writeProductionRollOrder(this.doc, sibling.id, nextOrder)
        })
      }
      writeProductionRoll(this.doc, roll)
      getProductionShotsMap(this.doc).set(shotId, shot)
    }, 'addProductionRoll')
    return roll
  }

  upsertProductionRoll(roll: ProductionRoll): void {
    const normalized = {
      ...roll,
      ...(roll.nodePositions !== undefined
        ? { nodePositions: normalizeProductionNodePositions(roll.nodePositions) }
        : {}),
      ...(roll.hiddenNodeIds !== undefined
        ? { hiddenNodeIds: normalizeProductionNodeIds(roll.hiddenNodeIds) }
        : {}),
      ...(roll.addedNodeIds !== undefined
        ? { addedNodeIds: normalizeProductionNodeIds(roll.addedNodeIds) }
        : {}),
      ...(roll.shootReferenceNodeIds !== undefined
        ? { shootReferenceNodeIds: normalizeProductionNodeIds(roll.shootReferenceNodeIds) }
        : {}),
      ...(roll.shootExcludedNodeIds !== undefined
        ? { shootExcludedNodeIds: normalizeProductionNodeIds(roll.shootExcludedNodeIds) }
        : {}),
    }
    this.transaction(() => {
      writeProductionRoll(this.doc, normalized)
    }, 'upsertProductionRoll')
  }

  moveProductionRoll(
    rollId: ProductionRollId,
    targetId: ProductionRollId,
    placement: 'before' | 'after',
  ): boolean {
    const roll = this.getProductionRoll(rollId)
    if (!roll || rollId === targetId) return false
    const siblings = this.getProductionRollsByScene(roll.sceneId)
    const source = siblings.findIndex(({ id }) => id === rollId)
    const target = siblings.findIndex(({ id }) => id === targetId)
    if (source < 0 || target < 0) return false
    const insertion = target + (placement === 'after' ? 1 : 0) - (source < target ? 1 : 0)
    if (insertion === source) return false
    siblings.splice(source, 1)
    siblings.splice(insertion, 0, roll)
    this.transaction(() => {
      siblings.forEach(({ id, order }, index) => {
        if (order !== index) writeProductionRollOrder(this.doc, id, index)
      })
    }, 'moveProductionRoll')
    return true
  }

  /** Deletes the roll together with all of its shots; recompacts roll orders. */
  deleteProductionRoll(rollId: ProductionRollId): void {
    const roll = this.getProductionRoll(rollId)
    this.transaction(() => {
      const rollsMap = getProductionRollsMap(this.doc)
      rollsMap.delete(rollId)
      deleteProductionRollOrder(this.doc, rollId)
      deleteProductionNodes(this.doc, rollId)
      if (!roll) return
      const shotsMap = getProductionShotsMap(this.doc)
      for (const shot of this.getProductionShotsByRoll(rollId)) {
        shotsMap.delete(shot.id)
        deleteShotStageReference(this.doc, shot.id)
      }
      const siblings = this.getProductionRollsByScene(roll.sceneId)
      for (let i = 0; i < siblings.length; i++) {
        const sibling = siblings[i]!
        if (sibling.order !== i) {
          writeProductionRollOrder(this.doc, sibling.id, i)
        }
      }
    }, 'deleteProductionRoll')
  }

  // ── production shots (制片分镜) ─────────────────────────────────────────

  getProductionShot(shotId: ProductionShotId): ProductionShot | undefined {
    const shots = this.doc.getMap(DRAMA_KEY).get('productionShots') as LoroMap | undefined
    const raw = shots?.get(shotId) as ProductionShot | undefined
    return raw ? projectShotStageReference(this.doc, raw) : undefined
  }

  /** Production shots of one scene, sorted by `order`. */
  getProductionShotsByScene(sceneId: SceneId): ProductionShot[] {
    const shots = this.doc.getMap(DRAMA_KEY).get('productionShots') as LoroMap | undefined
    const json = (shots?.toJSON() ?? {}) as Record<string, ProductionShot>
    return Object.values(json)
      .filter((shot) => shot.sceneId === sceneId)
      .map((shot) => projectShotStageReference(this.doc, shot))
      .sort((a, b) => a.order - b.order)
  }

  /** Production shots of one roll, sorted by 卷内 `order`. */
  getProductionShotsByRoll(rollId: ProductionRollId): ProductionShot[] {
    const shots = this.doc.getMap(DRAMA_KEY).get('productionShots') as LoroMap | undefined
    const json = (shots?.toJSON() ?? {}) as Record<string, ProductionShot>
    return Object.values(json)
      .filter((shot) => shot.rollId === rollId)
      .map((shot) => projectShotStageReference(this.doc, shot))
      .sort((a, b) => a.order - b.order)
  }

  upsertProductionShot(shot: ProductionShot): void {
    this.transaction(() => {
      getProductionShotsMap(this.doc).set(shot.id, { ...shot })
    }, 'upsertProductionShot')
  }

  upsertProductionShots(shots: readonly ProductionShot[]): void {
    this.transaction(() => {
      const map = getProductionShotsMap(this.doc)
      for (const shot of shots) map.set(shot.id, { ...shot })
    }, 'upsertProductionShots')
  }

  upsertProductionShotReferenceImages(
    rollId: ProductionRollId,
    updates: readonly { shot: ProductionShot; nodes: readonly ProductionImageNode[] }[],
  ): void {
    if (!updates.length || updates.some(({ shot }) => shot.rollId !== rollId)) return
    const roll = this.getProductionRoll(rollId)
    if (!roll) return
    const current = roll.imageNodes ?? []
    const existing = new Set(current.map(({ id }) => id))
    const additions = updates.flatMap(({ nodes }) => nodes).filter(({ id }) => !existing.has(id))
    this.transaction(() => {
      if (additions.length > 0) {
        writeKeyedNodeCollection(this.doc, rollId, productionNodeMaps.image, [...current, ...additions], roll.imageNodes)
      }
      const map = getProductionShotsMap(this.doc)
      for (const { shot } of updates) map.set(shot.id, { ...shot })
    }, 'upsertProductionShotReferenceImages')
  }

  deleteProductionShot(shotId: ProductionShotId): void {
    const shot = this.getProductionShot(shotId)
    this.transaction(() => {
      const map = getProductionShotsMap(this.doc)
      map.delete(shotId)
      deleteShotStageReference(this.doc, shotId)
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
      const moved = { ...shot, rollId: targetRollId, order: targetSiblings.length }
      delete moved.referenceNodeIds
      if (moved.referenceFrameNodeIds !== undefined) moved.referenceFrameNodeIds = []
      map.set(shotId, moved)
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

  moveProductionShotRelative(
    shotId: ProductionShotId,
    targetShotId: ProductionShotId,
    edge: 'before' | 'after',
    expectedRollId?: ProductionRollId,
  ): { rollId: ProductionRollId; sceneId: SceneId; moved: boolean; order: number } | undefined {
    const shot = this.getProductionShot(shotId)
    if (!shot?.rollId || !this.getProductionRoll(shot.rollId)) return undefined
    if (expectedRollId !== undefined && expectedRollId !== shot.rollId) return undefined
    const rollId = shot.rollId
    const siblings = this.getProductionShotsByRoll(rollId)
    const result = moveShotInOrder(siblings, shotId, targetShotId, edge)
    if (!result) return undefined
    if (result.moved) {
      this.upsertProductionShots(siblings.flatMap((sibling, order) =>
        sibling.order === order ? [] : [{ ...sibling, order }],
      ))
    }
    return { rollId, sceneId: shot.sceneId, ...result }
  }

  getEpisodeIds(): EpisodeId[] {
    const drama = this.doc.getMap(DRAMA_KEY)
    const episodes = drama.get('episodes') as LoroMap | undefined
    const metadata = episodes?.toJSON() as Record<string, EpisodeMeta> | undefined
    if (!metadata) return []
    const ids = Object.keys(metadata).sort() as EpisodeId[]
    const legacyIds = ids.filter((id) => metadata[id]?.order === undefined)
    const legacyOrders = new Map(legacyIds.map((id, index) => [id, index]))
    return ids.sort((a, b) => {
      const orderA = metadata[a]?.order ?? legacyOrders.get(a)!
      const orderB = metadata[b]?.order ?? legacyOrders.get(b)!
      if (orderA !== orderB) return orderA - orderB
      return a === b ? 0 : a < b ? -1 : 1
    })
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
    const drama = this.doc.getMap(DRAMA_KEY)
    const episodes = drama.get('episodes') as LoroMap | undefined
    const meta = episodes?.get(episodeId) as EpisodeMeta | undefined
    return meta?.title
  }

  /**
   * Uses the declared primary language or detects one across all episodes
   * for a drama created without a language setting.
   * Transition blocks and character cues are excluded: transition labels are
   * English by convention and character names are not prose.
   */
  getContentLanguage(): DramaContentLanguage | undefined {
    if (this.primaryLanguage) return this.primaryLanguage
    const parts: string[] = []
    for (const episodeId of this.getEpisodeIds()) {
      parts.push(this.getEpisodeTitle(episodeId) ?? '')
      for (const node of this.getEpisodeBlocks(episodeId)) {
        if (node.type === 'characterCue' || node.type === 'transition') continue
        parts.push(node.text)
      }
    }
    return detectDramaContentLanguage(parts.join('\n'))
  }

  getPreferredFormat(): ScriptFormat {
    const drama = this.doc.getMap(DRAMA_KEY)
    const settings = drama.get('settings') as LoroMap | undefined
    const value = settings?.get('preferredFormat')
    return value === 'asian' ? 'asian' : 'hollywood'
  }

  setPreferredFormat(format: ScriptFormat): void {
    const drama = this.doc.getMap(DRAMA_KEY)
    const settings = drama.ensureMergeableMap('settings')
    this.transaction(() => {
      settings.set('preferredFormat', format)
    }, 'setPreferredFormat')
  }

  getFormatConfig(): ScriptFormatConfig {
    const drama = this.doc.getMap(DRAMA_KEY)
    const settings = drama.get('settings') as LoroMap | undefined
    const stored = settings?.get('formatConfig') as Record<string, unknown> | undefined
    const parsed = ScriptFormatConfigSchema.safeParse(stored)
    return parsed.success ? parsed.data : { ...DEFAULT_FORMAT_CONFIG }
  }

  setFormatConfig(config: ScriptFormatConfig): void {
    const drama = this.doc.getMap(DRAMA_KEY)
    const settings = drama.ensureMergeableMap('settings')
    this.transaction(() => {
      settings.set('formatConfig', { ...config })
    }, 'setFormatConfig')
  }

  // ── production (制片) ──────────────────────────────────────────────────

  /** Per-scene roll state; every scene implicitly has one (empty until used). */
  getSceneProduction(sceneId: SceneId): SceneProduction {
    const drama = this.doc.getMap(DRAMA_KEY)
    const production = drama.get('production') as LoroMap | undefined
    const raw = production?.get(sceneId) as Omit<SceneProduction, 'sceneId'> | undefined
    return {
      sceneId,
      ...(raw ?? {}),
      ...(raw?.nodePositions !== undefined
        ? { nodePositions: normalizeProductionNodePositions(raw.nodePositions) }
        : {}),
    }
  }

  patchSceneProduction(sceneId: SceneId, patch: Partial<Omit<SceneProduction, 'sceneId'>>): void {
    const drama = this.doc.getMap(DRAMA_KEY)
    const production = drama.ensureMergeableMap('production')
    this.transaction(() => {
      const current = this.getSceneProduction(sceneId)
      production.set(sceneId, {
        ...current,
        ...patch,
        ...(patch.nodePositions !== undefined
          ? { nodePositions: normalizeProductionNodePositions(patch.nodePositions) }
          : {}),
        sceneId,
      })
    }, 'patchSceneProduction')
  }

  getProductionSettings(): ProductionSettings {
    const drama = this.doc.getMap(DRAMA_KEY)
    const settings = drama.get('settings') as LoroMap | undefined
    const stored = settings?.get('production') as Record<string, unknown> | undefined
    const parsed = ProductionSettingsSchema.safeParse(stored)
    return parsed.success
      ? { ...DEFAULT_PRODUCTION_SETTINGS, ...parsed.data }
      : { ...DEFAULT_PRODUCTION_SETTINGS }
  }

  setProductionSettings(settings: ProductionSettings): void {
    const drama = this.doc.getMap(DRAMA_KEY)
    const container = drama.ensureMergeableMap('settings')
    this.transaction(() => {
      container.set('production', { ...settings })
    }, 'setProductionSettings')
  }

  getDramaStats(dictionary: EntityDictionary): DramaStats {
    return getDramaStats(this, dictionary)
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

  /**
   * Replace `[from, to)` of a block's plain text while keeping inline mention
   * atoms outside that range. Mentions inside the replaced range are dropped
   * because the replacement no longer describes their old positions.
   */
  replaceBlockTextRange(blockId: BlockId, from: number, to: number, replacement: string): void {
    this.replaceBlockTextRanges([{ blockId, from, to, text: replacement }])
  }

  replaceBlockTextRanges(
    ranges: readonly { blockId: BlockId; from: number; to: number; text: string }[],
  ): void {
    const updates: { node: LoroMap; text: string; mentions: InlineMention[] }[] = []
    for (const { blockId, from, to, text: replacement } of ranges) {
      const found = findBlockNode(this.doc, blockId)
      if (!found) return
      const text = getNodeText(found.node)
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length) return
      const delta = replacement.length - (to - from)
      const mentions = getNodeMentions(found.node)
        .filter((mention) => mention.index < from || mention.index >= to)
        .map((mention) =>
          mention.index >= to ? { ...mention, index: mention.index + delta } : mention,
        )
      updates.push({ node: found.node, text: text.slice(0, from) + replacement + text.slice(to), mentions })
    }
    this.transaction(() => {
      for (const { node, text, mentions } of updates) writeNodeInlineContent(node, text, mentions)
    }, 'replaceBlockTextRange')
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

  transaction(fn: () => void, message: string, origin = this.recordingInteractiveEdit ? INTERACTIVE_EDIT_ORIGIN : 'local'): void {
    fn()
    this.doc.commit({ message, origin })
  }

  /**
   * Create an episode: meta entry in the shared `episodes` map plus an
   * initial tree of one blank sceneHeading and one blank action block, so the
   * editor and outline open on valid content. Call inside `transaction()`.
   */
  createEpisodeTree(input: { title: string; episodeId?: EpisodeId | undefined }): { episodeId: EpisodeId } {
    const episodeId = input.episodeId ?? createId('episode')
    const drama = this.doc.getMap(DRAMA_KEY)
    const episodes = drama.ensureMergeableMap('episodes')
    const order = this.getEpisodeIds().reduce((max, id, index) => {
      const meta = episodes.get(id) as EpisodeMeta | undefined
      return Math.max(max, meta?.order ?? index)
    }, -1) + 1
    episodes.set(episodeId, { episodeId, title: input.title, order })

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
    const drama = this.doc.getMap(DRAMA_KEY)
    const episodes = drama.get('episodes') as LoroMap | undefined
    const meta = episodes?.get(input.episodeId) as EpisodeMeta | undefined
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
    const drama = this.doc.getMap(DRAMA_KEY)
    const episodes = drama.get('episodes') as LoroMap | undefined
    episodes?.delete(episodeId)
    const children = getScriptChildren(getScriptMap(this.doc, episodeId))
    if (children.length > 0) children.delete(0, children.length)
  }

  setSceneSetRef(sceneId: SceneId, setId: SetId | null): void {
    for (const episodeId of this.getEpisodeIds()) {
      const index = findSceneHeadingIndex(this.doc, episodeId, sceneId)
      if (index !== undefined) {
        const node = getScriptChildren(getScriptMap(this.doc, episodeId)).get(index)
        if (node instanceof LoroMap) {
          const attrs = getNodeAttrs(node)
          writeSceneSetId(attrs, setId)
        }
        return
      }
    }
  }

  setSceneOmittedRef(sceneId: SceneId, omitted: boolean): void {
    for (const episodeId of this.getEpisodeIds()) {
      const index = findSceneHeadingIndex(this.doc, episodeId, sceneId)
      if (index !== undefined) {
        const node = getScriptChildren(getScriptMap(this.doc, episodeId)).get(index)
        if (node instanceof LoroMap) {
          const attrs = getNodeAttrs(node)
          attrs.set('omitted', omitted)
          // 旧文档用 status 存 OMITTED;写入新字段后删掉旧值,避免两者冲突。
          attrs.delete('status')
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

  replaceSceneHeading(heading: Extract<ScriptNode, { type: 'sceneHeading' }>): void {
    const found = findBlockNode(this.doc, heading.blockId)
    if (found?.node.get('nodeName') !== 'sceneHeading') throw new Error('scene heading not found')
    writeNode(found.node, heading)
    if (!heading.setId) writeSceneSetId(getNodeAttrs(found.node), null)
  }

  insertSceneHeading(input: SceneHeadingInput): { blockId: BlockId; sceneId: SceneId } {
    if (input.episodeId === INTERACTIVE_SCRIPT_ID && this.getInteractiveProjectMap()) {
      throw new Error('add an interactive node to create a scene in an interactive screenplay')
    }
    return this.writeSceneHeading(input)
  }

  private writeSceneHeading(input: SceneHeadingInput, prepend = false): { blockId: BlockId; sceneId: SceneId } {
    const blockId = `block_${randomSuffix()}` as BlockId
    const sceneId = `scene_${randomSuffix()}` as SceneId
    const script = getScriptMap(this.doc, input.episodeId)
    const children = getScriptChildren(script)

    let insertPos = prepend ? 0 : children.length
    if (prepend) {
      script.ensureMergeableMap('prependedScenes').set(sceneId, true)
    } else if (input.afterSceneId) {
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
    attrs.set('omitted', false)
    if (input.heading.setId) writeSceneSetId(attrs, input.heading.setId)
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

  /** Delete a non-heading block from its episode. Call inside `transaction()`. */
  deleteBlockNode(blockId: BlockId): void {
    const found = findBlockNode(this.doc, blockId)
    if (!found) throw new Error(`block ${blockId} not found`)
    if (found.node.get('nodeName') === 'sceneHeading') {
      throw new Error('cannot delete a scene heading block')
    }
    found.children.delete(found.index, 1)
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

  private seed(snapshot: DramaSnapshot): void {
    const drama = this.doc.getMap(DRAMA_KEY)
    drama.set('dramaId', snapshot.dramaId)

    // Shared cross-peer containers: episode/settings metadata use
    // `ensureMergeable*` so two independently-seeded replicas converge.
    const episodes = drama.ensureMergeableMap('episodes')
    const settings = drama.ensureMergeableMap('settings')
    settings.set('preferredFormat', 'hollywood')

    for (const [episodeId, episode] of Object.entries(snapshot.episodes)) {
      episodes.set(episodeId, {
        episodeId,
        title: episode.title,
        ...(episode.order !== undefined ? { order: episode.order } : {}),
      })
      const script = this.doc.getMap(scriptKey(episodeId as EpisodeId))
      writeScriptTree(script, episode.blocks)
    }

    if (snapshot.shots) {
      const shots = drama.ensureMergeableMap('shots')
      for (const [shotId, shot] of Object.entries(snapshot.shots)) {
        shots.set(shotId, { ...shot })
      }
    }

    if (snapshot.productionShots) {
      const productionShots = drama.ensureMergeableMap('productionShots')
      for (const [shotId, shot] of Object.entries(snapshot.productionShots)) {
        productionShots.set(shotId, { ...shot })
      }
    }

    if (snapshot.productionRolls) {
      for (const roll of Object.values(snapshot.productionRolls)) {
        writeProductionRoll(this.doc, roll)
      }
    }

    if (snapshot.production) {
      const production = drama.ensureMergeableMap('production')
      for (const [sceneId, record] of Object.entries(snapshot.production)) {
        production.set(sceneId, { ...record, sceneId })
      }
    }

    this.migrateLegacyProductionRolls()

    if (snapshot.productionSettings) {
      settings.set('production', { ...snapshot.productionSettings })
    }

    if (snapshot.storyboardSketchByScene) {
      const sketchSettings = drama.ensureMergeableMap('storyboardSketchByScene')
      for (const [sceneId, enabled] of Object.entries(snapshot.storyboardSketchByScene)) {
        sketchSettings.set(sceneId, enabled)
      }
    }

    if (snapshot.canvasCards) {
      const cards = drama.ensureMergeableMap('canvasCards')
      for (const card of Object.values(snapshot.canvasCards)) writeCanvasCard(cards, card)
    }

    if (snapshot.interactiveProject) {
      seedInteractiveState(drama.ensureMergeableMap('interactiveProject'), snapshot.interactiveProject)
    }

    this.doc.commit({ message: 'seed-drama', origin: SEED_ORIGIN })
  }

  /**
   * 旧快照没有 productionRolls:按场景合成单卷,归入缺 rollId 的既有分镜,
   * 并把仍有效的场级 videoSelectedAssetId 带到卷级。已废弃的场级/卷级
   * 首帧与接力字段、制片分镜画布坐标、旧分镜图与排除标记在这里统一清除。
   * 卷 id 由 sceneId 确定性推导,保证从同一快照种出的两个副本得到同一 Loro 图。
   */
  private migrateLegacyProductionRolls(): boolean {
    const drama = this.doc.getMap(DRAMA_KEY)
    const shotsRaw = drama.get('productionShots') as LoroMap | undefined
    const productionRaw = drama.get('production') as LoroMap | undefined
    const shotsJson = (shotsRaw?.toJSON() ?? {}) as Record<string, ProductionShot>
    const productionJson = (productionRaw?.toJSON() ?? {}) as Record<string, SceneProduction>
    const rollsJson = getProductionRollsMap(this.doc).toJSON() as Record<string, ProductionRoll>
    let changed = false

    const shotsMap = getProductionShotsMap(this.doc)
    for (const [shotId, shot] of Object.entries(shotsJson)) {
      const next: Record<string, unknown> = { ...shot }
      let shotChanged = false
      for (const key of ['canvasX', 'canvasY']) {
        if (key in next) {
          delete next[key]
          shotChanged = true
        }
      }
      if (shotChanged) {
        shotsMap.set(shotId, next as ProductionShot)
        shotsJson[shotId] = next as ProductionShot
        changed = true
      }
    }

    const rollsMap = getProductionRollsMap(this.doc)
    for (const [rollId, roll] of Object.entries(rollsJson)) {
      const next: Record<string, unknown> = { ...roll }
      let rollChanged = false
      for (const key of ['keyframeMode', 'continuity']) {
        if (key in next) {
          delete next[key]
          rollChanged = true
        }
      }
      if (rollChanged) {
        rollsMap.set(rollId, next as ProductionRoll)
        rollsJson[rollId] = next as ProductionRoll
        changed = true
      }
    }

    // 需要迁移的场景:有缺 rollId 的分镜,或场级还留着选中成片。
    const legacyScenes = new Set<SceneId>()
    for (const shot of Object.values(shotsJson)) {
      if (shot.rollId === undefined) legacyScenes.add(shot.sceneId)
    }
    for (const record of Object.values(productionJson)) {
      if (record.videoSelectedAssetId !== undefined) legacyScenes.add(record.sceneId)
    }
    const scenesWithRoll = new Set(Object.values(rollsJson).map((roll) => roll.sceneId))
    for (const sceneId of [...legacyScenes].sort()) {
      const record = productionJson[sceneId]
      if (scenesWithRoll.has(sceneId)) {
        if (record?.videoSelectedAssetId !== undefined) {
          const existing = Object.values(rollsJson).find((roll) => roll.sceneId === sceneId)
          if (existing && existing.videoSelectedAssetId === undefined) {
            const next = { ...existing, videoSelectedAssetId: record.videoSelectedAssetId }
            rollsMap.set(existing.id, next)
            rollsJson[existing.id] = next
            changed = true
          }
        }
        continue
      }
      const sceneShots = Object.values(shotsJson).filter((shot) => shot.sceneId === sceneId)
      const episodeId = sceneShots[0]?.episodeId ?? this.getScene(sceneId)?.episodeId
      if (!episodeId) continue
      const rollId = `proll_mig_${sceneId}` as ProductionRollId
      const roll = {
        id: rollId,
        episodeId,
        sceneId,
        order: 0,
        ...(record?.videoSelectedAssetId
          ? { videoSelectedAssetId: record.videoSelectedAssetId }
          : {}),
        createdAt: 0,
      }
      rollsMap.set(rollId, roll)
      rollsJson[rollId] = roll
      scenesWithRoll.add(sceneId)
      changed = true
      for (const shot of sceneShots) {
        if (shot.rollId === undefined) {
          shotsMap.set(shot.id, { ...shot, rollId })
          changed = true
        }
      }
    }

    // 所有场级报废字段都从 Loro 原始值里删掉,避免 exportSnapshot 再次写回。
    for (const [sceneId, record] of Object.entries(productionJson)) {
      if (!productionRaw) break
      const next: Record<string, unknown> = { ...record }
      let recordChanged = false
      for (const key of [
        'storyboardAssetId',
        'excludedFromProduction',
        'keyframeMode',
        'continuity',
        'videoSelectedAssetId',
      ]) {
        if (key in next) {
          delete next[key]
          recordChanged = true
        }
      }
      if (recordChanged) {
        productionRaw.set(sceneId, next as SceneProduction)
        changed = true
      }
    }
    return changed
  }

  /** Run the production-data cleanup again after replaying updates. */
  migrateLegacyProductionData(): boolean {
    if (!this.migrateLegacyProductionRolls()) return false
    this.doc.commit({ message: 'migrate-legacy-production', origin: SEED_ORIGIN })
    return true
  }
}

// ─── factory helpers ────────────────────────────────────────────────────────

export function createDramaSession(
  snapshot?: DramaSnapshot,
  primaryLanguage?: DramaPrimaryLanguage,
): DramaSession {
  return new DramaSession(snapshot, undefined, primaryLanguage)
}

export function createInitialDramaSession({ dramaId, medium, title, artStyle, aspectRatio, interactiveMode = 'graph' }: {
  dramaId: DramaId
  medium: DramaMedium
  title: string
  artStyle?: string | undefined
  aspectRatio?: InteractiveProject['aspectRatio']
  interactiveMode?: 'graph' | 'legacy'
}): DramaSession {
  const productionSettings = artStyle ? { ...DEFAULT_PRODUCTION_SETTINGS, artStyle } : DEFAULT_PRODUCTION_SETTINGS
  if (medium === 'interactive' && interactiveMode === 'graph') {
    return createDramaSession({
      dramaId,
      episodes: { [INTERACTIVE_SCRIPT_ID]: { episodeId: INTERACTIVE_SCRIPT_ID, title, order: 0, blocks: [] } },
      interactiveProject: {
        ...(aspectRatio !== undefined && { aspectRatio }),
        variables: [],
        flows: [{ id: createId('flow'), name: title, variables: [], nodes: [], edges: [] }],
      },
      productionSettings,
    })
  }
  const draft = createDramaSession({
    dramaId,
    episodes: {},
    ...(artStyle ? { productionSettings } : {}),
  })
  draft.transaction(() => {
    draft.createEpisodeTree({ title, episodeId: medium === 'interactive' ? INTERACTIVE_SCRIPT_ID : undefined })
  }, 'createEpisode')
  return createDramaSession(draft.exportSnapshot())
}

export function exportDramaSnapshot(session: DramaSession): DramaSnapshot {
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
  attrs.set('blockId', block.blockId)
  switch (block.type) {
    case 'sceneHeading':
      attrs.set('sceneId', block.sceneId)
      attrs.set('intExt', block.intExt)
      if (block.setId) writeSceneSetId(attrs, block.setId)
      attrs.set('timeOfDay', block.timeOfDay)
      attrs.set('omitted', readSceneOmittedValue(block))
      attrs.delete('status')
      break
    case 'characterCue':
      if (block.characterId) attrs.set('characterId', block.characterId)
      break
    case 'transition':
      if (block.kind) attrs.set('kind', block.kind)
      break
    case 'note':
      attrs.set('visibility', block.visibility)
      break
    case 'choiceGroup':
      if (block.parentOptionId) attrs.set('parentOptionId', block.parentOptionId)
      break
    case 'choiceOption':
      attrs.set('groupId', block.groupId)
      attrs.set('once', block.once)
      attrs.set('fallback', block.fallback)
      attrs.set('conditions', block.conditions)
      attrs.set('effects', block.effects)
      break
    case 'choiceJoin':
      attrs.set('groupId', block.groupId)
      break
    case 'jump':
      attrs.set('target', block.target)
      break
  }
  writeNodeContent(node, block)
}

/**
 * Write a block's inline content: the plain text plus any mention atoms
 * (character or prop) interleaved at their text offsets, matching the
 * loro-prosemirror encoding (LoroText runs and atom LoroMaps in one
 * `children` list) so the editor binding reads back the identical node
 * structure.
 */
function writeNodeInlineContent(
  node: LoroMap,
  text: string,
  mentions: readonly InlineMention[],
): void {
  const sorted = [...mentions].sort((a, b) => a.index - b.index)
  if (sorted.length === 0) {
    setNodeText(node, text)
    return
  }
  const children = node.getOrCreateContainer('children', new LoroList())
  if (children.length > 0) children.delete(0, children.length)
  let cursor = 0
  for (const mention of sorted) {
    const index = Math.min(Math.max(mention.index, cursor), text.length)
    if (index > cursor) {
      const run = children.insertContainer(children.length, new LoroText()).getAttached()!
      run.insert(0, text.slice(cursor, index))
    }
    const atom = children.insertContainer(children.length, new LoroMap()).getAttached()!
    if ('characterId' in mention) {
      atom.set('nodeName', 'characterMention')
      getNodeAttrs(atom).set('characterId', mention.characterId)
    } else {
      atom.set('nodeName', 'propMention')
      const attrs = getNodeAttrs(atom)
      attrs.set('propId', mention.propId)
      attrs.set('name', mention.name)
    }
    atom.getOrCreateContainer('children', new LoroList())
    cursor = index
  }
  if (cursor < text.length) {
    const run = children.insertContainer(children.length, new LoroText()).getAttached()!
    run.insert(0, text.slice(cursor))
  }
}

function writeNodeContent(node: LoroMap, block: ScriptNode): void {
  const mentions =
    'mentions' in block && block.mentions ? block.mentions : []
  writeNodeInlineContent(node, block.text, mentions)
}

function scriptNodesInOrder(script: LoroMap): LoroMap[] {
  const children = script.get('children')
  if (!(children instanceof LoroList)) return []
  const nodes = children.toArray().filter((child): child is LoroMap => child instanceof LoroMap)
  const prepended = getInteractiveMap(script, 'prependedScenes')
  if (!prepended) return nodes
  const original: LoroMap[] = []
  const newScenes: LoroMap[][] = []
  let scene = original
  for (const node of nodes) {
    if (node.get('nodeName') === 'sceneHeading') {
      const sceneId = getNodeAttrs(node).get('sceneId')
      scene = typeof sceneId === 'string' && prepended.get(sceneId) === true ? [] : original
      if (scene !== original) newScenes.push(scene)
    }
    scene.push(node)
  }
  return original.concat(...newScenes.reverse())
}

function decodeScriptTree(script: LoroMap, strict = false): ScriptNode[] {
  return scriptNodesInOrder(script).map((node) => decodeNode(node, strict))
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
        setId: attrs ? readSceneSetId(attrs) : null,
        timeOfDay: (attrs?.get('timeOfDay') as string | undefined) ?? '',
        omitted: readSceneOmitted(attrs),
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
    case 'choiceGroup': {
      const parentOptionId = attrs?.get('parentOptionId') as BlockId | undefined
      return { type, blockId, text, ...(parentOptionId ? { parentOptionId } : {}) }
    }
    case 'interactiveEnd':
      return { type, blockId, text }
    case 'choiceOption':
      return {
        type, blockId, text,
        groupId: (attrs?.get('groupId') as BlockId | undefined) ?? '',
        ...ChoiceRulesSchema.parse({
          once: attrs?.get('once'),
          fallback: attrs?.get('fallback'),
          conditions: attrs?.get('conditions'),
          effects: attrs?.get('effects'),
        }),
      }
    case 'choiceJoin':
      return { type, blockId, groupId: (attrs?.get('groupId') as BlockId | undefined) ?? '', text: '' }
    case 'jump':
      return { type, blockId, target: JumpTargetSchema.nullable().parse(attrs?.get('target') ?? null), text: '' }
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

/** 新文档读 `omitted`;旧文档的 `status === 'omitted'` 继续兼容。 */
function readSceneOmitted(attrs: LoroMap | undefined): boolean {
  if (!attrs) return false
  return readSceneOmittedValue({
    omitted: attrs.get('omitted'),
    status: attrs.get('status'),
  })
}

function readSceneOmittedValue(value: { omitted?: unknown; status?: unknown }): boolean {
  const omitted = value.omitted
  if (typeof omitted === 'boolean') return omitted
  return value.status === 'omitted'
}

function findBlockNode(
  doc: LoroDoc,
  blockId: BlockId,
): { episodeId: EpisodeId; children: LoroList; index: number; node: LoroMap } | undefined {
  const episodes = doc.getMap(DRAMA_KEY).get('episodes') as LoroMap | undefined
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
