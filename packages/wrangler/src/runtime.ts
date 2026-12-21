import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import {
  parseCheckpoint,
  type FilmPlayerCheckpoint,
  type FilmPlayerCheckpointV1,
  type FilmPlayerCheckpointV2,
  type FilmPlayerCheckpointV3,
} from './checkpoint.js'
import { filmPityVariables, interactionPathParent, isFilmFallback, parseFilmManifest } from './manifest.js'
import type {
  FilmAction,
  FilmChallenge,
  FilmCheck,
  FilmChoiceWindow,
  FilmDrawChallenge,
  FilmDrawOutcome,
  FilmEdge,
  FilmEffect,
  FilmManifest,
  FilmManifestV1,
  FilmManifestV2,
  FilmManifestV3,
  FilmNode,
  FilmPathBinding,
  FilmRule,
  FilmVariable,
  NodeRef,
} from './manifest.js'

export type VisitToken = { runId: symbol; visit: number }
export type MediaTicket = VisitToken & { kind: 'video'; ref: NodeRef; mediaRef?: string }
export type TrailEntry = { ref: NodeRef; visit: number; edgeId?: string | undefined }

export type FilmChallengeIntent =
  | { type: 'open'; challengeId: string }
  | { type: 'close'; challengeId: string }
  | { type: 'draw'; challengeId: string }
  | { type: 'submit'; challengeId: string; value: string; expectedAttemptsRemaining?: number }

export type FilmInteractionIntent =
  | { type: 'choose'; edgeId: string }
  | { type: 'trigger'; actionId: string }
  | { type: 'respond'; optionId: string }
  | FilmPathIntent
  | FilmChallengeIntent

export type FilmPathIntent = { type: 'select-path'; path: string }
export type FilmPathOption = { path: string; label: string; edgeId?: string }
type PathState = NonNullable<FilmPlayerCheckpointV3['interactionPath']>

export type FilmInteractionPath = FilmPathOption & {
  phase: PathState['phase']
  isLeaf: boolean
  audioRef?: string
}

export type FilmChallengeOutcome =
  | { kind: 'unlock'; challengeId: string; status: 'unlocked' | 'incorrect' | 'locked'; attemptsRemaining: number }
  | { kind: 'draw'; challengeId: string; outcomeId: string; label: string }

export type FilmInteractionRejection =
  | 'stale-media'
  | 'invalid-time'
  | 'window-closed'
  | 'action-unavailable'
  | 'condition-not-met'
  | 'action-used'
  | 'choice-unavailable'
  | 'choice-locked'
  | 'invalid-input'
  | 'invalid-effect'
  | 'result-unavailable'
  | 'challenge-unavailable'
  | 'challenge-complete'

export type FilmInteractionResult =
  | { accepted: true; outcome?: FilmChallengeOutcome }
  | { accepted: false; reason: FilmInteractionRejection; diagnostic?: FilmDiagnostic }

export type FilmDiagnostic =
  | { code: 'missingEntry'; target?: NodeRef | undefined }
  | { code: 'missingTarget'; source: NodeRef; target: NodeRef; edgeId: string }
  | { code: 'noAvailableExit'; source: NodeRef }
  | { code: 'automaticStepLimit'; source: NodeRef }
  | { code: 'missingMediaAsset'; source: NodeRef }
  | {
    code: 'invalidEffect'; source: NodeRef; variableId: string
    edgeId?: string | undefined; effectPath: (string | number)[]
  }

export type FilmPlayerSnapshot = {
  current: NodeRef | undefined
  visitToken: VisitToken | undefined
  trail: readonly TrailEntry[]
  globalValues: Readonly<Record<string, boolean | number>>
  flowValues: Readonly<Record<string, boolean | number>>
  options: readonly FilmEdge[]
  pathOptions?: readonly FilmPathOption[]
  interactionPath?: FilmInteractionPath
  actions: readonly FilmAction[]
  mediaTimeMs: number
  pendingChoice: FilmEdge | undefined
  pendingResultEdgeId?: string
  selectedFollowUpId?: string
  pendingMedia: MediaTicket | undefined
  mediaEnded?: true
  challenge?: FilmChallengeSnapshot
  finished?: true
  ending: string | undefined
  diagnostic: FilmDiagnostic | undefined
}

export type FilmChallengeSnapshot = {
  id: string
  kind: FilmChallenge['kind']
  label: string
  open: boolean
  complete: boolean
  attemptsRemaining: number
  digits?: number
  allowIncomplete?: boolean
  outcomes?: readonly { id: string; label: string; imageRef?: string }[]
  outcome?: FilmChallengeOutcome
}

export type FilmPlayer<Checkpoint extends FilmPlayerCheckpoint = FilmPlayerCheckpoint> = {
  view(): FilmPlayerSnapshot
  choose(edgeId: string, visit: VisitToken): boolean
  updateMediaTime(ticket: MediaTicket, timeMs: number): boolean
  chooseMedia(edgeId: string, ticket: MediaTicket, timeMs: number): boolean
  triggerAction(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  openFollowUp(ticket: MediaTicket): FilmEdge['followUp']
  skipFollowUp(ticket: MediaTicket): boolean
  openInteractionPaths(ticket: MediaTicket): boolean
  skipInteractionPaths(ticket: MediaTicket): boolean
  dispatch(intent: FilmInteractionIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  completeMedia(ticket: MediaTicket): boolean
  checkpoint(): Checkpoint
}

type Values = Map<string, FilmVariable['initial']>
type Scopes = readonly Values[]
type ManagedValues = ReadonlyMap<Values, ReadonlySet<string>>

type ChallengeState = {
  config: FilmChallenge
  open: boolean
  attemptsRemaining: number
  complete: boolean
  outcome?: FilmChallengeOutcome | undefined
  skipped?: true | undefined
}

const MAX_AUTOMATIC_STEPS = 100

function sha256Hex(input: string): string {
  return bytesToHex(sha256(input))
}

function createRandom(seed: number) {
  let state = seed >>> 0 || 1
  return {
    get state() { return state },
    restore(next: number) { state = next },
    next() {
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      state >>>= 0
      return state / 0x100000000
    },
  }
}

function accepted(): FilmInteractionResult {
  return { accepted: true }
}

function rejected(reason: FilmInteractionRejection): FilmInteractionResult {
  return { accepted: false, reason }
}

function matchesRef(left: NodeRef, right: NodeRef): boolean {
  return left.flowId === right.flowId && left.nodeId === right.nodeId
}

function valuesOf(variables: readonly FilmVariable[]): Values {
  return new Map(variables.map(({ id, initial }) => [id, initial]))
}

function findValueScope(scopes: Scopes, variableId: string): Values | undefined {
  return scopes.find((values) => values.has(variableId))
}

function checkMatches({ variableId, operator, value }: FilmCheck, scopes: Scopes): boolean {
  const current = findValueScope(scopes, variableId)?.get(variableId)
  if (current === undefined) return false
  if (operator === 'eq') return current === value
  if (operator === 'ne') return current !== value
  if (typeof current !== 'number' || typeof value !== 'number') return false
  switch (operator) {
    case 'gt': return current > value
    case 'gte': return current >= value
    case 'lt': return current < value
    case 'lte': return current <= value
  }
}

function ruleMatches(rule: FilmRule | undefined, scopes: Scopes): boolean {
  if (!rule) return true
  return rule.mode === 'any'
    ? rule.checks.some((check) => checkMatches(check, scopes))
    : rule.checks.every((check) => checkMatches(check, scopes))
}

function applyEffectsLegacy(effects: readonly FilmEffect[] | undefined, scopes: Scopes): void {
  for (const { variableId, operation, value } of effects ?? []) {
    const values = findValueScope(scopes, variableId)
    if (!values) continue
    if (operation === 'set') {
      values.set(variableId, value)
    } else {
      const current = values.get(variableId)
      if (typeof current === 'number' && typeof value === 'number') values.set(variableId, current + value)
    }
  }
}

type EffectBatch = {
  effects: readonly FilmEffect[] | undefined
  scopes: Scopes
  field: readonly (string | number)[]
}

type EffectFailure = {
  batchIndex: number
  variableId: string
  effectIndex: number
  field: 'operation' | 'value' | 'variableId'
}

function applyEffectBatches(
  batches: readonly EffectBatch[],
  managed: ManagedValues | undefined,
): EffectFailure | undefined {
  if (!managed) {
    for (const { effects, scopes } of batches) applyEffectsLegacy(effects, scopes)
    return undefined
  }
  const staged = new Map<Values, Values>()
  for (const [batchIndex, { effects, scopes }] of batches.entries()) {
    for (const [effectIndex, { variableId, operation, value }] of (effects ?? []).entries()) {
      const scope = findValueScope(scopes, variableId)
      const failure = (field: EffectFailure['field']) => ({ batchIndex, effectIndex, variableId, field })
      if (!scope || managed.get(scope)?.has(variableId)) return failure('variableId')
      const updates = staged.get(scope) ?? new Map()
      const current = updates.get(variableId) ?? scope.get(variableId)
      let next = value
      if (operation === 'set') {
        if (typeof current === 'boolean' ? typeof value !== 'boolean' : !Number.isSafeInteger(value)) {
          return failure('value')
        }
      } else {
        if (typeof current !== 'number' || typeof value !== 'number') return failure('operation')
        if (!Number.isSafeInteger(value) || !Number.isSafeInteger(current + value)) {
          return failure('value')
        }
        next = current + value
      }
      updates.set(variableId, next)
      staged.set(scope, updates)
    }
  }
  for (const [values, updates] of staged) {
    for (const [variableId, value] of updates) values.set(variableId, value)
  }
  return undefined
}

function compareEdges(left: FilmEdge, right: FilmEdge): number {
  return left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
}

function validTime(timeMs: number): boolean {
  return Number.isFinite(timeMs) && timeMs >= 0
}

function windowOpenAt(window: FilmChoiceWindow, timeMs: number): boolean {
  return timeMs >= window.openAtMs && (window.closeAtMs === undefined || timeMs < window.closeAtMs)
}

function sameIds(left: readonly { id: string }[], right: readonly { id: string }[]): boolean {
  return left.length === right.length && left.every(({ id }, index) => id === right[index]?.id)
}

function nextContinuation(edges: readonly FilmEdge[]): FilmEdge | undefined {
  const continuations = edges.filter(({ kind }) => kind === 'continue')
  return continuations.find((edge) => !isFilmFallback(edge)) ?? continuations[0]
}

function createChallengeState(config: FilmChallenge): ChallengeState {
  return {
    config,
    open: false,
    attemptsRemaining: config.kind === 'unlock' ? config.maxAttempts : 0,
    complete: false,
  }
}

function pickDrawOutcome(draw: FilmDrawChallenge, random: ReturnType<typeof createRandom>): FilmDrawOutcome {
  const total = draw.outcomes.reduce((sum, { weight }) => sum + weight, 0)
  let roll = random.next() * total
  for (const outcome of draw.outcomes) {
    if (outcome.weight === 0) continue
    roll -= outcome.weight
    if (roll < 0) return outcome
  }
  return draw.outcomes.filter(({ weight }) => weight > 0).at(-1) ?? draw.outcomes[0]!
}

function savedValuesMatch(variables: readonly FilmVariable[], values: Record<string, number | boolean>): boolean {
  return Object.keys(values).length === new Set(variables.map(({ id }) => id)).size
    && variables.every(({ id, type }) =>
      Object.hasOwn(values, id) && (type === 'boolean' ? typeof values[id] === 'boolean' : Number.isSafeInteger(values[id])))
}

function challengeStateMatches({ config, outcome, complete, attemptsRemaining, open, skipped }: ChallengeState): boolean {
  if (skipped) return config.kind === 'draw' && config.allowIncomplete === true
    && !open && !complete && !outcome && attemptsRemaining === 0
  if (config.kind === 'draw') {
    return attemptsRemaining === 0 && (outcome === undefined ? !complete
      : complete && outcome.kind === 'draw'
        && config.outcomes.some(({ id, label }) => id === outcome.outcomeId && label === outcome.label))
  }
  if (!outcome) return !complete && attemptsRemaining === config.maxAttempts
  if (outcome.kind !== 'unlock' || attemptsRemaining !== outcome.attemptsRemaining
    || attemptsRemaining >= config.maxAttempts) return false
  if (outcome.status === 'locked') return complete && attemptsRemaining === 0
  return outcome.status === 'unlocked' ? complete : !complete && attemptsRemaining > 0
}

function challengeResultEdgeId(challenge: ChallengeState | undefined): string | undefined {
  if (!challenge?.complete || !challenge.outcome) return undefined
  const { config, outcome } = challenge
  if (config.kind === 'draw' && outcome.kind === 'draw') {
    return config.outcomes.find(({ id }) => id === outcome.outcomeId)?.resultEdgeId
  }
  if (config.kind === 'unlock' && outcome.kind === 'unlock') {
    if (outcome.status === 'locked') return config.lockedResultEdgeId
    if (outcome.status === 'unlocked') return config.successResultEdgeId
  }
  return undefined
}

type FilmPlayerOptions = { startAt?: NodeRef; seed?: number; checkpoint?: unknown }

export function createFilmPlayer(source: FilmManifestV1, options?: FilmPlayerOptions): FilmPlayer<FilmPlayerCheckpointV1>
export function createFilmPlayer(source: FilmManifestV2, options?: FilmPlayerOptions): FilmPlayer<FilmPlayerCheckpointV2>
export function createFilmPlayer(source: FilmManifestV3, options?: FilmPlayerOptions): FilmPlayer<FilmPlayerCheckpointV3>
export function createFilmPlayer(source: FilmManifest, options?: FilmPlayerOptions): FilmPlayer
export function createFilmPlayer(
  source: FilmManifest,
  { startAt, seed: requestedSeed, checkpoint }: FilmPlayerOptions = {},
): FilmPlayer {
  const manifest = parseFilmManifest(source)
  const saved = checkpoint === undefined ? undefined : parseCheckpoint(checkpoint)
  let signature: string | undefined
  const manifestSignature = () => signature ??= `sha256:${sha256Hex(JSON.stringify(manifest))}`
  if (saved && (saved.schemaVersion !== manifest.schemaVersion || saved.manifestSignature !== manifestSignature())) {
    throw new Error('Film player checkpoint does not match the manifest.')
  }
  const usesV2Settlement = manifest.schemaVersion >= 2
  if (saved && saved.schemaVersion >= 2 && (!savedValuesMatch(manifest.variables, saved.globalValues)
    || Object.keys(saved.flowValues).length !== new Set(manifest.flows.map(({ id }) => id)).size
    || manifest.flows.some(({ id, variables }) =>
      !Object.hasOwn(saved.flowValues, id) || !savedValuesMatch(variables, saved.flowValues[id]!)))) {
    throw new Error('Film player checkpoint has invalid variable values.')
  }
  const runId = Symbol('film-player-run')
  const random = createRandom(saved?.rngState ?? requestedSeed ?? Math.floor(Math.random() * 0x1_0000_0000))
  const globalValues: Values = saved
    ? new Map(Object.entries(saved.globalValues))
    : valuesOf(manifest.variables)
  const flowValues = new Map(manifest.flows.map((flow) => [
    flow.id,
    saved?.flowValues[flow.id]
      ? new Map(Object.entries(saved.flowValues[flow.id]!))
      : valuesOf(flow.variables),
  ]))
  const managedValues = usesV2Settlement
    ? new Map([...filmPityVariables(manifest)].flatMap(([flowId, ids]) => {
        const values = flowId === undefined ? globalValues : flowValues.get(flowId)
        return values ? [[values, ids] as const] : []
      }))
    : undefined
  const trail: TrailEntry[] = saved ? structuredClone(saved.trail) : []
  let current: NodeRef | undefined
  let pendingMedia: MediaTicket | undefined
  let ending: string | undefined
  let diagnostic: FilmDiagnostic | undefined
  let options: FilmEdge[] = []
  let pathOptions: FilmPathOption[] = []
  let pathBindings: Map<string, FilmPathBinding> | undefined
  let pathParents = new Set<string | undefined>()
  let pathState: PathState | undefined
  let actions: FilmAction[] = []
  let timedWindow: FilmChoiceWindow | undefined
  let visitAction: FilmAction | undefined
  let pendingChoice: FilmEdge | undefined
  let pendingResultEdgeId: string | undefined
  let followUpOpen = false
  let selectedFollowUpId: string | undefined
  let actionUsed = false
  let mediaEnded = false
  let mediaTimeMs = 0
  let visitChallenge: ChallengeState | undefined

  function mediaTicket(ref: NodeRef, media: NonNullable<FilmNode['media']>): MediaTicket {
    return { runId, kind: 'video', ref, visit: trail.length,
      ...(media.ref !== undefined && { mediaRef: media.ref }) }
  }

  function findFlow(flowId: string) {
    return manifest.flows.find(({ id }) => id === flowId)
  }

  function findNode(ref: NodeRef): FilmNode | undefined {
    return findFlow(ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
  }

  function scopeFor(flowId: string): Scopes {
    const local = flowValues.get(flowId)
    return local ? [globalValues, local] : [globalValues]
  }

  function findEdge(ref: NodeRef, edgeId: string, kind?: FilmEdge['kind']): FilmEdge | undefined {
    return findFlow(ref.flowId)?.edges.find((edge) =>
      edge.id === edgeId && matchesRef(edge.from, ref) && (kind === undefined || edge.kind === kind))
  }

  function setPathBindings(node: FilmNode | undefined) {
    const bindings = timedWindow && node?.interactionPlugin?.pathBindings
    pathBindings = bindings ? new Map(Object.entries(bindings)) : undefined
    pathParents = new Set(pathBindings ? [...pathBindings].flatMap(([path, binding]) => {
      const parent = interactionPathParent(path)
      return [
        ...(parent !== undefined ? [parent] : []),
        ...(binding.responses !== undefined ? [path] : []),
      ]
    }) : [])
  }

  function pathEdge(path: string): FilmEdge | undefined {
    const id = pathBindings?.get(path)?.edgeId
    const edge = current && id && findEdge(current, id, 'choice')
    return edge && !edge.followUp ? edge : undefined
  }

  function describePath(path: string): FilmPathOption {
    const binding = pathBindings?.get(path)
    const parentPath = interactionPathParent(path)
    const response = parentPath === undefined ? undefined : pathBindings?.get(parentPath)?.responses
      ?.find(({ id }) => path === `${parentPath}/${id}`)
    const edge = pathEdge(path)
    return { path, label: response?.label ?? binding?.label ?? edge?.label ?? path, ...(edge && { edgeId: edge.id }) }
  }

  function pathsAt(timeMs: number): FilmPathOption[] {
    if (!current || !timedWindow || !pathBindings || pendingChoice
      || (pathState ? pathState.phase !== 'waiting' : !windowOpenAt(timedWindow, timeMs))) return []
    const bindings = pathBindings
    const scopes = scopeFor(current.flowId)
    const available = (path: string, binding: FilmPathBinding): FilmPathOption[] => {
      if (pathParents.has(path)) return binding.edgeId === undefined ? [describePath(path)] : []
      const edge = pathEdge(path)
      return edge && findNode(edge.to) && ruleMatches(edge.rule, scopes) ? [describePath(path)] : []
    }
    const parentPath = pathState?.path
    if (parentPath === undefined) {
      return [...bindings].flatMap(([path, binding]) =>
        interactionPathParent(path) === undefined ? available(path, binding) : [])
    }
    const parent = bindings.get(parentPath)
    if (parent?.responses !== undefined) {
      return parent.responses.flatMap(({ id }) => {
        const path = `${parentPath}/${id}`
        const binding = bindings.get(path)
        return binding ? available(path, binding) : []
      })
    }
    return [...bindings].flatMap(([path, binding]) =>
      interactionPathParent(path) === parentPath ? available(path, binding) : [])
  }

  function effectFailureDiagnostic(
    failure: EffectFailure,
    field: readonly (string | number)[],
    source: NodeRef,
    edgeId?: string,
  ): FilmDiagnostic {
    return {
      code: 'invalidEffect',
      source: { ...source },
      variableId: failure.variableId,
      ...(edgeId !== undefined && { edgeId }),
      effectPath: [...field, failure.effectIndex, failure.field],
    }
  }

  function enter(ref: NodeRef, node: FilmNode, edgeId?: string): void {
    diagnostic = undefined
    current = { ...ref }
    const visit = trail.length + 1
    trail.push({ ref: current, visit, ...(edgeId === undefined ? {} : { edgeId }) })
    ending = node.ending
    pendingMedia = node.media ? mediaTicket(current, node.media) : undefined
    timedWindow = pendingMedia && !node.challenge && ending === undefined ? node.choiceWindow : undefined
    setPathBindings(node)
    pathState = undefined
    pathOptions = []
    visitAction = pendingMedia && !node.challenge && ending === undefined ? node.action : undefined
    visitChallenge = pendingMedia && ending === undefined && node.challenge
      ? createChallengeState(node.challenge)
      : undefined
    pendingChoice = undefined
    pendingResultEdgeId = undefined
    followUpOpen = false
    selectedFollowUpId = undefined
    actionUsed = false
    mediaEnded = false
    actions = []
    mediaTimeMs = 0
    if (pendingMedia && !pendingMedia.mediaRef) diagnostic = { code: 'missingMediaAsset', source: current }
  }

  function availableEdges(ref: NodeRef): FilmEdge[] {
    const scopes = scopeFor(ref.flowId)
    return (findFlow(ref.flowId)?.edges ?? [])
      .filter((edge) => edge.kind !== 'result' && matchesRef(edge.from, ref) && ruleMatches(edge.rule, scopes))
      .sort(compareEdges)
  }

  function visitMatches(token: VisitToken): boolean {
    return token?.runId === runId && token.visit === trail.length && trail.length > 0
  }

  function hasOutgoingEdge(ref: NodeRef): boolean {
    return findFlow(ref.flowId)?.edges.some(({ from }) => matchesRef(from, ref)) ?? false
  }

  function stopWithoutExit(ref: NodeRef): void {
    if (hasOutgoingEdge(ref)) diagnostic = { code: 'noAvailableExit', source: ref }
  }

  function ticketMatches(ticket: MediaTicket): boolean {
    return Boolean(pendingMedia?.mediaRef && visitMatches(ticket)
      && ticket.kind === pendingMedia.kind
      && ticket.mediaRef === pendingMedia.mediaRef
      && ticket.ref && matchesRef(ticket.ref, pendingMedia.ref))
  }

  function availableActionAt(timeMs: number): FilmAction | undefined {
    if (!current || !visitAction || actionUsed || (!mediaEnded && !windowOpenAt(visitAction, timeMs))) return undefined
    return ruleMatches(visitAction.rule, scopeFor(current.flowId)) ? visitAction : undefined
  }

  function acceptsIncomplete(challenge: ChallengeState) {
    return challenge.config.kind === 'draw' && challenge.config.allowIncomplete === true
  }

  function challengeWindowOpen(challenge: ChallengeState, timeMs: number) {
    return (mediaEnded && !acceptsIncomplete(challenge)) || windowOpenAt(challenge.config, timeMs)
  }

  function drawDeadlineReached(challenge: ChallengeState, timeMs: number) {
    const { closeAtMs } = challenge.config
    return acceptsIncomplete(challenge) && closeAtMs !== undefined && timeMs >= closeAtMs
  }

  function challengeVisibleAt(timeMs: number): boolean {
    return Boolean(visitChallenge && !visitChallenge.skipped && (visitChallenge.open
      || (!visitChallenge.complete && challengeWindowOpen(visitChallenge, timeMs))))
  }

  function refreshInteractiveState(timeMs: number): boolean {
    const wasVisible = challengeVisibleAt(mediaTimeMs)
    if (visitChallenge && !visitChallenge.complete && !visitChallenge.skipped && drawDeadlineReached(visitChallenge, timeMs)) {
      visitChallenge.open = false
      visitChallenge.skipped = true
    }
    const challengeChanged = wasVisible !== challengeVisibleAt(timeMs)
    mediaTimeMs = timeMs
    const availableOptions = current && timedWindow && !pendingChoice && !pathBindings
      && (mediaEnded || windowOpenAt(timedWindow, timeMs))
      ? availableEdges(current).filter(({ kind }) => kind === 'choice')
      : []
    const currentAction = availableActionAt(timeMs)
    const availableActions = currentAction ? [currentAction] : []
    const availablePaths = pathsAt(timeMs)
    const changed = challengeChanged || !sameIds(options, availableOptions) || !sameIds(actions, availableActions)
      || availablePaths.length !== pathOptions.length || availablePaths.some(({ path }, index) => path !== pathOptions[index]?.path)
    options = availableOptions
    actions = availableActions
    pathOptions = availablePaths
    return changed
  }

  function follow(edge: FilmEdge, acceptChoice = false): boolean {
    const target = findNode(edge.to)
    if (!target) {
      if (!acceptChoice) {
        diagnostic = { code: 'missingTarget', source: edge.from, target: edge.to, edgeId: edge.id }
        options = []
      }
      return false
    }
    const sourceScopes = scopeFor(edge.from.flowId)
    const batches = [
      ...(acceptChoice ? [{ field: ['onAcceptEffects'], effects: edge.onAcceptEffects, scopes: sourceScopes }] : []),
      { field: ['effects'], effects: edge.effects, scopes: sourceScopes },
      { field: ['nodeEffects'], effects: target.effects, scopes: scopeFor(edge.to.flowId) },
    ]
    const failure = applyEffectBatches(batches, managedValues)
    if (failure) {
      if (!acceptChoice) {
        diagnostic = effectFailureDiagnostic(failure, batches[failure.batchIndex]!.field, edge.from, edge.id)
        options = []
      }
      return false
    }
    enter(edge.to, target, edge.id)
    return true
  }

  function advance(): void {
    options = []
    let steps = 0
    while (current && !pendingMedia && ending === undefined) {
      const edges = availableEdges(current)
      const choices = edges.filter(({ kind }) => kind === 'choice')
      if (choices.length > 0) {
        options = choices
        return
      }
      const next = nextContinuation(edges)
      if (!next) {
        stopWithoutExit(current)
        return
      }
      if (steps === MAX_AUTOMATIC_STEPS) {
        diagnostic = { code: 'automaticStepLimit', source: current }
        return
      }
      if (!follow(next)) return
      steps += 1
    }
  }

  if (saved) {
    current = trail.at(-1)?.ref
    const node = current && findNode(current)
    if ((current && !node) || (saved.mediaPending && !node?.media)) {
      throw new Error('Film player checkpoint has an invalid node or media reference.')
    }
    pendingMedia = saved.mediaPending && current && node?.media ? mediaTicket(current, node.media) : undefined
    ending = node?.ending
    diagnostic = saved.diagnostic
    if (current && diagnostic?.code === 'noAvailableExit' && !hasOutgoingEdge(current)) diagnostic = undefined
    timedWindow = pendingMedia && !node?.challenge && ending === undefined ? node?.choiceWindow : undefined
    setPathBindings(node)
    visitAction = pendingMedia && !node?.challenge && ending === undefined ? node?.action : undefined
    const exits = current ? availableEdges(current) : []
    if (!pendingMedia) options = exits.filter(({ id }) => saved.postClipOptionIds.includes(id))
    if (saved.pendingChoiceId) {
      pendingChoice = current && findEdge(current, saved.pendingChoiceId, 'choice')
      if (!timedWindow || !pendingChoice) throw new Error('Film player checkpoint has an invalid pending choice.')
    }
    followUpOpen = saved.followUpOpen && Boolean(pendingChoice?.followUp)
    const selectedFollowUp = pendingChoice?.followUp?.options.find(({ id }) => id === saved.selectedFollowUpId)
    selectedFollowUpId = selectedFollowUp?.id
    actionUsed = saved.actionUsed
    mediaEnded = Boolean(pendingMedia && saved.mediaEnded)
    mediaTimeMs = saved.mediaTimeMs
    if (pendingMedia && node?.challenge && ending === undefined) {
      const config = node.challenge
      const state = saved.challenge
      if (!state || (state.outcome && (state.outcome.kind !== config.kind || state.outcome.challengeId !== config.id))
        || (config.kind === 'unlock' && (state.attemptsRemaining > config.maxAttempts
          || (!state.complete && state.attemptsRemaining === 0)))) {
        throw new Error('Film player checkpoint has an invalid challenge state.')
      }
      visitChallenge = { config, ...state }
    }
    if (saved.schemaVersion !== 1) {
      const invalidTrail = trail.some(({ ref, visit, edgeId }, index) => {
        if (visit !== index + 1 || !findNode(ref)) return true
        const previous = trail[index - 1]
        if (!previous) return edgeId !== undefined
        const edge = edgeId && findEdge(previous.ref, edgeId)
        return !edge || !matchesRef(edge.to, ref)
      })
      if (invalidTrail) throw new Error('Film player checkpoint has an invalid trail.')
      if (options.some(({ kind }) => kind !== 'choice') || options.length !== saved.postClipOptionIds.length) {
        throw new Error('Film player checkpoint has an invalid post-clip option.')
      }
      if (saved.followUpOpen !== followUpOpen || saved.selectedFollowUpId !== selectedFollowUpId
        || (followUpOpen && selectedFollowUp !== undefined)
        || (saved.followUpSkipped && (!pendingChoice?.followUp || followUpOpen || selectedFollowUp !== undefined))) {
        throw new Error('Film player checkpoint has an invalid follow-up state.')
      }
      if (saved.followUpSkipped) followUpOpen = true
      if ((saved.challenge && !visitChallenge) || (visitChallenge && !challengeStateMatches(visitChallenge))) {
        throw new Error('Film player checkpoint has an invalid challenge result.')
      }
      const challengeResultId = challengeResultEdgeId(visitChallenge)
      const resultEdgeId = selectedFollowUp?.resultEdgeId ?? challengeResultId
      if (resultEdgeId !== saved.pendingResultEdgeId
        || (resultEdgeId !== undefined && (!current || !findEdge(current, resultEdgeId, 'result')))) {
        throw new Error('Film player checkpoint has an invalid pending result.')
      }
      pendingResultEdgeId = resultEdgeId
    }
    if (saved.schemaVersion === 3 && (saved.interactionPath || (pathBindings && pendingChoice))) {
      const selection = saved.interactionPath
      const binding = selection && pathBindings?.get(selection.path)
      const edge = selection && pathEdge(selection.path)
      const isGroup = selection && pathParents.has(selection.path)
      if (!selection || !binding || (isGroup ? binding.edgeId !== undefined || pendingChoice !== undefined
        : !edge || edge.id !== pendingChoice?.id || selection.phase !== 'closed')) {
        throw new Error('Film player checkpoint has an invalid interaction path.')
      }
      for (let parent = interactionPathParent(selection.path); parent; parent = interactionPathParent(parent)) {
        if (!pathBindings?.has(parent) || pathBindings.get(parent)?.edgeId !== undefined) {
          throw new Error('Film player checkpoint has an invalid interaction path parent.')
        }
      }
      pathState = selection
    }
    if (pendingMedia) refreshInteractiveState(mediaTimeMs)
  } else {
    const entry = startAt ? { ...startAt } : manifest.entry
    const entryNode = entry && findNode(entry)
    if (entry && entryNode) {
      const failure = applyEffectBatches(
        [{ effects: entryNode.effects, scopes: scopeFor(entry.flowId), field: ['effects'] }],
        managedValues,
      )
      if (failure) {
        diagnostic = effectFailureDiagnostic(failure, ['effects'], entry)
      } else {
        enter(entry, entryNode)
        advance()
      }
    } else {
      diagnostic = { code: 'missingEntry', ...(entry ? { target: entry } : {}) }
    }
  }

  return {
    view() {
      const localValues = current ? flowValues.get(current.flowId) : undefined
      const selectedBinding = pathState && pathBindings?.get(pathState.path)
      const finished = current && !pendingMedia && (ending !== undefined || (!diagnostic && !hasOutgoingEdge(current)))
      return {
        current: current && { ...current },
        visitToken: current && { runId, visit: trail.length },
        trail: structuredClone(trail),
        globalValues: Object.fromEntries(globalValues),
        flowValues: localValues ? Object.fromEntries(localValues) : {},
        options: structuredClone(options),
        ...(pathBindings && { pathOptions: structuredClone(pathOptions) }),
        ...(pathState && selectedBinding && {
          interactionPath: {
            ...describePath(pathState.path), phase: pathState.phase, isLeaf: !pathParents.has(pathState.path),
            ...(selectedBinding.audioRef && { audioRef: selectedBinding.audioRef }),
          },
        }),
        actions: structuredClone(actions),
        mediaTimeMs,
        pendingChoice: structuredClone(pendingChoice),
        ...(pendingResultEdgeId !== undefined && { pendingResultEdgeId }),
        ...(selectedFollowUpId !== undefined && { selectedFollowUpId }),
        pendingMedia: pendingMedia && { ...pendingMedia, ref: { ...pendingMedia.ref } },
        ...(mediaEnded && { mediaEnded: true }),
        ...(visitChallenge && challengeVisibleAt(mediaTimeMs) && {
          challenge: {
              id: visitChallenge.config.id,
              kind: visitChallenge.config.kind,
              label: visitChallenge.config.label,
              open: visitChallenge.open,
              complete: visitChallenge.complete,
              attemptsRemaining: visitChallenge.attemptsRemaining,
              ...(visitChallenge.config.kind === 'unlock' && { digits: visitChallenge.config.digits }),
              ...(visitChallenge.config.kind === 'draw' && {
                ...(acceptsIncomplete(visitChallenge) && { allowIncomplete: true }),
                outcomes: visitChallenge.config.outcomes.map(({ id, label, imageRef }) => ({
                  id, label, ...(imageRef !== undefined && { imageRef }),
                })),
              }),
              ...(visitChallenge.outcome && { outcome: structuredClone(visitChallenge.outcome) }),
          },
        }),
        ...(finished && { finished: true }),
        ending: pendingMedia ? undefined : ending,
        diagnostic: structuredClone(diagnostic),
      }
    },
    choose(edgeId, visit) {
      if (!visitMatches(visit) || pendingMedia || ending !== undefined) return false
      const edge = options.find(({ id }) => id === edgeId)
      if (!edge) return false
      const followed = follow(edge, usesV2Settlement)
      if (followed) advance()
      return followed || !usesV2Settlement
    },
    updateMediaTime(ticket, timeMs) {
      if (!current || !pendingMedia || !ticketMatches(ticket) || !validTime(timeMs)) return false
      return refreshInteractiveState(timeMs)
    },
    chooseMedia(edgeId, ticket, timeMs) {
      return chooseMediaResult(edgeId, ticket, timeMs).accepted
    },
    triggerAction(actionId, ticket, timeMs) {
      return triggerActionResult(actionId, ticket, timeMs)
    },
    openFollowUp(ticket) {
      if (!ticketMatches(ticket) || selectedFollowUpId || !pendingChoice?.followUp) return undefined
      followUpOpen = true
      return structuredClone(pendingChoice.followUp)
    },
    skipFollowUp() {
      return false
    },
    openInteractionPaths(ticket) {
      if (!ticketMatches(ticket) || !pathState || pathState.phase === 'closed') return false
      pathState.phase = 'waiting'
      refreshInteractiveState(mediaTimeMs)
      return true
    },
    skipInteractionPaths(ticket) {
      if (!ticketMatches(ticket) || !pathState || pathState.phase === 'closed') return false
      pathState.phase = 'closed'
      refreshInteractiveState(mediaTimeMs)
      return true
    },
    dispatch(intent, ticket, timeMs) {
      if ('challengeId' in intent) return challengeActionResult(intent, ticket, timeMs)
      if (intent.type === 'select-path') return selectInteractionPath(intent.path, ticket, timeMs)
      if (intent.type === 'respond') {
        if (!current || !ticketMatches(ticket)) return rejected('stale-media')
        if (selectedFollowUpId) return rejected('choice-locked')
        if (!followUpOpen) return rejected('choice-unavailable')
        const optionIndex = pendingChoice?.followUp?.options.findIndex(({ id }) => id === intent.optionId) ?? -1
        const option = pendingChoice?.followUp?.options[optionIndex]
        if (!option) return rejected('choice-unavailable')
        if (usesV2Settlement && !validTime(timeMs)) return rejected('invalid-time')
        if (option.resultEdgeId && !findEdge(current, option.resultEdgeId, 'result')) {
          return rejected('result-unavailable')
        }
        const failure = applyEffectBatches(
          [{
            effects: option.effects,
            scopes: scopeFor(current.flowId),
            field: ['followUp', 'options', optionIndex, 'effects'],
          }],
          managedValues,
        )
        if (failure) {
          return {
            accepted: false,
            reason: 'invalid-effect',
            diagnostic: effectFailureDiagnostic(failure, ['followUp', 'options', optionIndex, 'effects'],
              current, pendingChoice?.id),
          }
        }
        selectedFollowUpId = option.id
        pendingResultEdgeId = option.resultEdgeId
        followUpOpen = false
        refreshInteractiveState(mediaTimeMs)
        return accepted()
      }
      return intent.type === 'trigger'
        ? triggerActionResult(intent.actionId, ticket, timeMs)
        : chooseMediaResult(intent.edgeId, ticket, timeMs)
    },
    checkpoint() {
      const shared = {
        manifestSignature: manifestSignature(),
        rngState: random.state,
        globalValues: Object.fromEntries(globalValues),
        flowValues: Object.fromEntries(
          [...flowValues].map(([flowId, values]) => [flowId, Object.fromEntries(values)]),
        ),
        trail: structuredClone(trail),
        mediaPending: Boolean(pendingMedia),
        ...(mediaEnded && { mediaEnded: true as const }),
        postClipOptionIds: pendingMedia ? [] : options.map(({ id }) => id),
        pendingChoiceId: pendingChoice?.id,
        followUpOpen,
        selectedFollowUpId,
        actionUsed,
        mediaTimeMs,
        challenge: visitChallenge && {
          open: visitChallenge.open,
          attemptsRemaining: visitChallenge.attemptsRemaining,
          complete: visitChallenge.complete,
          outcome: structuredClone(visitChallenge.outcome),
          ...(visitChallenge.skipped && { skipped: true as const }),
        },
      }
      if (usesV2Settlement) {
        const checkpoint = {
          ...shared,
          diagnostic: structuredClone(diagnostic),
          ...(pendingResultEdgeId !== undefined && { pendingResultEdgeId }),
        }
        return manifest.schemaVersion === 3
          ? { ...checkpoint, schemaVersion: 3, ...(pathState && { interactionPath: { ...pathState } }) }
          : { ...checkpoint, schemaVersion: 2 }
      }
      const checkpoint: FilmPlayerCheckpointV1 = {
        schemaVersion: 1,
        ...shared,
        diagnostic: diagnostic?.code === 'invalidEffect' ? undefined : structuredClone(diagnostic),
      }
      return checkpoint
    },
    completeMedia(ticket) {
      if (!current || !ticketMatches(ticket) || (pathState && pathState.phase !== 'closed')) return false
      mediaEnded = true
      refreshInteractiveState(mediaTimeMs)
      const available = availableEdges(current)
      const hasChoice = available.some(({ kind }) => kind === 'choice')
      if (!pathBindings && ((timedWindow && hasChoice && !pendingChoice)
        || (pendingChoice?.followUp && !selectedFollowUpId)
        || (!hasChoice && availableActionAt(mediaTimeMs)))) return false
      if (visitChallenge && (visitChallenge.complete ? visitChallenge.open : !acceptsIncomplete(visitChallenge))) return false

      const timed = Boolean(timedWindow || visitChallenge)
      const lockedChoice = pendingChoice
      const incompleteResultEdgeId = visitChallenge?.config.kind === 'draw'
        && !visitChallenge.complete && acceptsIncomplete(visitChallenge)
        ? visitChallenge.config.incompleteResultEdgeId : undefined
      const resultEdgeId = pendingResultEdgeId ?? incompleteResultEdgeId
      pendingMedia = undefined
      mediaEnded = false
      timedWindow = undefined
      setPathBindings(undefined)
      pathState = undefined
      pathOptions = []
      visitAction = undefined
      visitChallenge = undefined
      pendingChoice = undefined
      const resultEdge = resultEdgeId
        ? findEdge(current, resultEdgeId, 'result')
        : undefined
      pendingResultEdgeId = undefined
      followUpOpen = false
      if (usesV2Settlement) selectedFollowUpId = undefined
      options = []
      actions = []
      if (timed && current) {
        const next = resultEdge ?? lockedChoice ?? nextContinuation(available)
        if (!next) {
          stopWithoutExit(current)
          return true
        }
        if (!follow(next)) return true
      }
      advance()
      return true
    },
  }

  function challengeActionResult(
    intent: FilmChallengeIntent,
    ticket: MediaTicket,
    timeMs: number,
  ): FilmInteractionResult {
    if (!current || !pendingMedia || !ticketMatches(ticket)) return rejected('stale-media')
    if (!validTime(timeMs)) return rejected('invalid-time')
    const challenge = visitChallenge
    if (!challenge || challenge.config.id !== intent.challengeId) return rejected('challenge-unavailable')
    if (intent.type === 'close') {
      if (!challenge.open) return rejected('challenge-unavailable')
      if (!challenge.complete && !acceptsIncomplete(challenge)) return rejected('challenge-unavailable')
      challenge.open = false
      if (!challenge.complete) challenge.skipped = true
      refreshInteractiveState(timeMs)
      return accepted()
    }
    if (challenge.complete || challenge.skipped) return rejected('challenge-complete')
    if (intent.type === 'open') {
      if (!challengeWindowOpen(challenge, timeMs)) return rejected('window-closed')
      if (challenge.open) return rejected('challenge-unavailable')
      challenge.open = true
      refreshInteractiveState(timeMs)
      return accepted()
    }
    if (!challenge.open) return rejected('challenge-unavailable')
    const scopes = scopeFor(current.flowId)
    if (intent.type === 'draw') {
      const draw = challenge.config
      if (draw.kind !== 'draw') return rejected('challenge-unavailable')
      if (drawDeadlineReached(challenge, timeMs)) return rejected('window-closed')
      const pity = draw.fixedOutcomeId === undefined ? draw.pity : undefined
      const pityValues = pity ? findValueScope(scopes, pity.variableId) : undefined
      const pityValue = pity && pityValues?.get(pity.variableId)
      if (usesV2Settlement && pity && (typeof pityValue !== 'number' || !Number.isSafeInteger(pityValue) || pityValue < 0)) {
        return rejected('invalid-effect')
      }
      const forcedId = draw.fixedOutcomeId
        ?? (pity && typeof pityValue === 'number' && pityValue >= pity.afterMisses ? pity.outcomeId : undefined)
      const rngBefore = random.state
      const outcome = (forcedId && draw.outcomes.find(({ id }) => id === forcedId)) || pickDrawOutcome(draw, random)
      if (outcome.resultEdgeId && !findEdge(current, outcome.resultEdgeId, 'result')) {
        random.restore(rngBefore)
        return rejected('result-unavailable')
      }
      const outcomeIndex = draw.outcomes.indexOf(outcome)
      const failure = applyEffectBatches(
        [{ effects: outcome.effects, scopes, field: ['challenge', 'outcomes', outcomeIndex, 'effects'] }],
        managedValues,
      )
      if (failure) {
        random.restore(rngBefore)
        return {
          accepted: false,
          reason: 'invalid-effect',
          diagnostic: effectFailureDiagnostic(failure, ['challenge', 'outcomes', outcomeIndex, 'effects'],
            current, draw.id),
        }
      }
      if (pity && pityValues && typeof pityValue === 'number') {
        pityValues.set(pity.variableId, outcome.id === pity.outcomeId ? 0 : pityValue + 1)
      }
      challenge.complete = true
      pendingResultEdgeId = outcome.resultEdgeId
      const result: FilmChallengeOutcome = {
        kind: 'draw',
        challengeId: draw.id,
        outcomeId: outcome.id,
        label: outcome.label,
      }
      challenge.outcome = result
      refreshInteractiveState(timeMs)
      return { accepted: true, outcome: { ...result } }
    }
    const unlock = challenge.config
    if (unlock.kind !== 'unlock') return rejected('challenge-unavailable')
    if (typeof intent.value !== 'string' || intent.value.length !== unlock.digits || /[^0-9]/.test(intent.value)) {
      return rejected('invalid-input')
    }
    if (usesV2Settlement && intent.expectedAttemptsRemaining !== challenge.attemptsRemaining) {
      return rejected('invalid-input')
    }
    const correct = `sha256:${sha256Hex(intent.value)}` === unlock.answerHash
    const locked = !correct && challenge.attemptsRemaining === 1
    const resultEdgeId = correct ? unlock.successResultEdgeId : locked ? unlock.lockedResultEdgeId : undefined
    if (resultEdgeId && !findEdge(current, resultEdgeId, 'result')) return rejected('result-unavailable')
    const batches = correct
      ? [{ effects: unlock.successEffects, scopes, field: ['challenge', 'successEffects'] }]
      : [
          { effects: unlock.failureEffects, scopes, field: ['challenge', 'failureEffects'] },
          ...(locked ? [{ effects: unlock.lockedEffects, scopes, field: ['challenge', 'lockedEffects'] }] : []),
        ]
    const failure = applyEffectBatches(batches, managedValues)
    if (failure) {
      return {
        accepted: false,
        reason: 'invalid-effect',
        diagnostic: effectFailureDiagnostic(failure, batches[failure.batchIndex]!.field, current, unlock.id),
      }
    }
    challenge.attemptsRemaining -= 1
    challenge.complete = correct || challenge.attemptsRemaining === 0
    pendingResultEdgeId = resultEdgeId
    const result: FilmChallengeOutcome = {
      kind: 'unlock',
      challengeId: unlock.id,
      status: correct ? 'unlocked' : challenge.complete ? 'locked' : 'incorrect',
      attemptsRemaining: challenge.attemptsRemaining,
    }
    challenge.outcome = result
    refreshInteractiveState(timeMs)
    return { accepted: true, outcome: { ...result } }
  }

  function chooseMediaResult(edgeId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult {
    if (!current || !pendingMedia || !ticketMatches(ticket)) return rejected('stale-media')
    if (!validTime(timeMs)) return rejected('invalid-time')
    if (pendingChoice) return rejected('choice-locked')
    if (pathBindings) return rejected('choice-unavailable')
    if (!timedWindow) return rejected('choice-unavailable')
    if (!mediaEnded && !windowOpenAt(timedWindow, timeMs)) return rejected('window-closed')
    const edge = availableEdges(current).find(({ id, kind }) => id === edgeId && kind === 'choice')
    if (!edge) return rejected('choice-unavailable')
    const acceptBatches: EffectBatch[] = usesV2Settlement
      ? [{ effects: edge.onAcceptEffects, scopes: scopeFor(current.flowId), field: ['onAcceptEffects'] }]
      : []
    if (acceptBatches.length > 0) {
      const failure = applyEffectBatches(acceptBatches, managedValues)
      if (failure) {
        return {
          accepted: false,
          reason: 'invalid-effect',
          diagnostic: effectFailureDiagnostic(failure, ['onAcceptEffects'], current, edge.id),
        }
      }
    }
    pendingChoice = edge
    refreshInteractiveState(timeMs)
    return { accepted: true }
  }

  function selectInteractionPath(path: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult {
    if (!current || !ticketMatches(ticket)) return rejected('stale-media')
    if (!validTime(timeMs)) return rejected('invalid-time')
    if (!timedWindow || !pathBindings) return rejected('choice-unavailable')
    if (pathState && pathState.phase !== 'waiting') return rejected('choice-locked')
    if (!pathState && !windowOpenAt(timedWindow, timeMs)) return rejected('window-closed')
    if (!pathsAt(timeMs).some((option) => option.path === path)) return rejected('choice-unavailable')
    const binding = pathBindings.get(path)!
    const edge = pathEdge(path)
    const scopes = scopeFor(current.flowId)
    const batches = [
      { effects: binding.onSelectEffects, scopes, field: ['interactionPlugin', 'pathBindings', path, 'onSelectEffects'] },
      { effects: edge?.onAcceptEffects, scopes, field: ['onAcceptEffects'] },
    ]
    const failure = applyEffectBatches(batches, managedValues)
    if (failure) {
      return {
        accepted: false,
        reason: 'invalid-effect',
        diagnostic: effectFailureDiagnostic(failure, batches[failure.batchIndex]!.field, current, edge?.id),
      }
    }
    pendingChoice = edge
    pathState = { path, phase: edge ? 'closed' : 'settling' }
    refreshInteractiveState(timeMs)
    return accepted()
  }

  function triggerActionResult(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult {
    if (!current || !pendingMedia || !ticketMatches(ticket)) return rejected('stale-media')
    if (!validTime(timeMs)) return rejected('invalid-time')
    if (pathState && pathState.phase !== 'closed') return rejected('action-unavailable')
    const action = visitAction
    if (!action || action.id !== actionId) return rejected('action-unavailable')
    if (actionUsed) return rejected('action-used')
    if (!mediaEnded && !windowOpenAt(action, timeMs)) return rejected('window-closed')
    if (!ruleMatches(action.rule, scopeFor(current.flowId))) return rejected('condition-not-met')
    const failure = applyEffectBatches(
      [{ effects: action.effects, scopes: scopeFor(current.flowId), field: ['action', 'effects'] }],
      managedValues,
    )
    if (failure) {
      return {
        accepted: false,
        reason: 'invalid-effect',
        diagnostic: effectFailureDiagnostic(failure, ['action', 'effects'], current, action.id),
      }
    }
    actionUsed = true
    refreshInteractiveState(timeMs)
    return accepted()
  }
}
