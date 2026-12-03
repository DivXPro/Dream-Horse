import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { checkpointSchema, type FilmPlayerCheckpoint } from './checkpoint.js'
import { isFilmFallback, parseFilmManifest } from './manifest.js'
import type {
  FilmAction,
  FilmChallenge,
  FilmCheck,
  FilmChoiceWindow,
  FilmDrawChallenge,
  FilmDrawOutcome,
  FilmEdge,
  FilmEffect,
  FilmManifestV1,
  FilmNode,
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
  | { type: 'submit'; challengeId: string; value: string }

export type FilmInteractionIntent =
  | { type: 'choose'; edgeId: string }
  | { type: 'trigger'; actionId: string }
  | { type: 'respond'; optionId: string }
  | FilmChallengeIntent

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
  | 'challenge-unavailable'
  | 'challenge-complete'

export type FilmInteractionResult =
  | { accepted: true; outcome?: FilmChallengeOutcome }
  | { accepted: false; reason: FilmInteractionRejection }

export type FilmDiagnostic =
  | { code: 'missingEntry'; target?: NodeRef | undefined }
  | { code: 'missingTarget'; source: NodeRef; target: NodeRef; edgeId: string }
  | { code: 'noAvailableExit'; source: NodeRef }
  | { code: 'automaticStepLimit'; source: NodeRef }
  | { code: 'missingMediaAsset'; source: NodeRef }

export type FilmPlayerSnapshot = {
  current: NodeRef | undefined
  visitToken: VisitToken | undefined
  trail: readonly TrailEntry[]
  globalValues: Readonly<Record<string, boolean | number>>
  flowValues: Readonly<Record<string, boolean | number>>
  options: readonly FilmEdge[]
  actions: readonly FilmAction[]
  mediaTimeMs: number
  pendingChoice: FilmEdge | undefined
  selectedFollowUpId?: string
  pendingMedia: MediaTicket | undefined
  challenge?: FilmChallengeSnapshot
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
  outcome?: FilmChallengeOutcome
}

export type FilmPlayer = {
  view(): FilmPlayerSnapshot
  choose(edgeId: string, visit: VisitToken): boolean
  updateMediaTime(ticket: MediaTicket, timeMs: number): boolean
  chooseMedia(edgeId: string, ticket: MediaTicket, timeMs: number): boolean
  triggerAction(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  openFollowUp(ticket: MediaTicket): FilmEdge['followUp']
  dispatch(intent: FilmInteractionIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  completeMedia(ticket: MediaTicket): boolean
  checkpoint(): FilmPlayerCheckpoint
}

type Values = Map<string, FilmVariable['initial']>
type Scopes = readonly Values[]

type ChallengeState = {
  config: FilmChallenge
  open: boolean
  attemptsRemaining: number
  complete: boolean
  outcome?: FilmChallengeOutcome | undefined
}

const MAX_AUTOMATIC_STEPS = 100

function sha256Hex(input: string): string {
  return bytesToHex(sha256(input))
}

function createRandom(seed: number) {
  let state = seed >>> 0 || 1
  return {
    get state() { return state },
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

function applyEffects(effects: readonly FilmEffect[] | undefined, scopes: Scopes): void {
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

export function createFilmPlayer(
  source: FilmManifestV1,
  { startAt, seed: requestedSeed, checkpoint }: {
    startAt?: NodeRef
    seed?: number
    checkpoint?: unknown
  } = {},
): FilmPlayer {
  const manifest = parseFilmManifest(source)
  const saved = checkpoint === undefined ? undefined : checkpointSchema.parse(checkpoint)
  let signature: string | undefined
  const manifestSignature = () => signature ??= `sha256:${sha256Hex(JSON.stringify(manifest))}`
  if (saved && saved.manifestSignature !== manifestSignature()) {
    throw new Error('Film player checkpoint does not match the manifest.')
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
  const trail: TrailEntry[] = saved ? structuredClone(saved.trail) : []
  let current: NodeRef | undefined
  let pendingMedia: MediaTicket | undefined
  let ending: string | undefined
  let diagnostic: FilmDiagnostic | undefined
  let options: FilmEdge[] = []
  let actions: FilmAction[] = []
  let timedWindow: FilmChoiceWindow | undefined
  let visitAction: FilmAction | undefined
  let pendingChoice: FilmEdge | undefined
  let followUpOpen = false
  let selectedFollowUpId: string | undefined
  let actionUsed = false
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

  function enter(ref: NodeRef, node: FilmNode, edgeId?: string): void {
    diagnostic = undefined
    applyEffects(node.effects, scopeFor(ref.flowId))
    current = { ...ref }
    const visit = trail.length + 1
    trail.push({ ref: current, visit, ...(edgeId === undefined ? {} : { edgeId }) })
    ending = node.ending
    pendingMedia = node.media ? mediaTicket(current, node.media) : undefined
    timedWindow = pendingMedia && !node.challenge && ending === undefined ? node.choiceWindow : undefined
    visitAction = pendingMedia && !node.challenge && ending === undefined ? node.action : undefined
    visitChallenge = pendingMedia && ending === undefined && node.challenge
      ? createChallengeState(node.challenge)
      : undefined
    pendingChoice = undefined
    followUpOpen = false
    selectedFollowUpId = undefined
    actionUsed = false
    actions = []
    mediaTimeMs = 0
    if (pendingMedia && !pendingMedia.mediaRef) diagnostic = { code: 'missingMediaAsset', source: current }
  }

  function availableEdges(ref: NodeRef): FilmEdge[] {
    const scopes = scopeFor(ref.flowId)
    return (findFlow(ref.flowId)?.edges ?? [])
      .filter((edge) => matchesRef(edge.from, ref) && ruleMatches(edge.rule, scopes))
      .sort(compareEdges)
  }

  function visitMatches(token: VisitToken): boolean {
    return token?.runId === runId && token.visit === trail.length && trail.length > 0
  }

  function ticketMatches(ticket: MediaTicket): boolean {
    return Boolean(pendingMedia?.mediaRef && visitMatches(ticket)
      && ticket.kind === pendingMedia.kind
      && ticket.mediaRef === pendingMedia.mediaRef
      && ticket.ref && matchesRef(ticket.ref, pendingMedia.ref))
  }

  function availableActionAt(timeMs: number): FilmAction | undefined {
    if (!current || !visitAction || actionUsed || !windowOpenAt(visitAction, timeMs)) return undefined
    return ruleMatches(visitAction.rule, scopeFor(current.flowId)) ? visitAction : undefined
  }

  function challengeVisibleAt(timeMs: number): boolean {
    return Boolean(visitChallenge && (visitChallenge.open
      || (!visitChallenge.complete && windowOpenAt(visitChallenge.config, timeMs))))
  }

  function refreshInteractiveState(timeMs: number): boolean {
    const challengeChanged = challengeVisibleAt(mediaTimeMs) !== challengeVisibleAt(timeMs)
    mediaTimeMs = timeMs
    const availableOptions = current && timedWindow && !pendingChoice && windowOpenAt(timedWindow, timeMs)
      ? availableEdges(current).filter(({ kind }) => kind === 'choice')
      : []
    const currentAction = availableActionAt(timeMs)
    const availableActions = currentAction ? [currentAction] : []
    const changed = challengeChanged || !sameIds(options, availableOptions) || !sameIds(actions, availableActions)
    options = availableOptions
    actions = availableActions
    return changed
  }

  function follow(edge: FilmEdge): boolean {
    const target = findNode(edge.to)
    if (!target) {
      diagnostic = { code: 'missingTarget', source: edge.from, target: edge.to, edgeId: edge.id }
      options = []
      return false
    }
    applyEffects(edge.effects, scopeFor(edge.from.flowId))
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
        diagnostic = { code: 'noAvailableExit', source: current }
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
    timedWindow = pendingMedia && !node?.challenge && ending === undefined ? node?.choiceWindow : undefined
    visitAction = pendingMedia && !node?.challenge && ending === undefined ? node?.action : undefined
    const exits = current ? availableEdges(current) : []
    if (!pendingMedia) options = exits.filter(({ id }) => saved.postClipOptionIds.includes(id))
    if (saved.pendingChoiceId) {
      pendingChoice = current && findFlow(current.flowId)?.edges.find(({ id, kind, from }) =>
        id === saved.pendingChoiceId && kind === 'choice' && matchesRef(from, current!))
      if (!timedWindow || !pendingChoice) throw new Error('Film player checkpoint has an invalid pending choice.')
    }
    followUpOpen = saved.followUpOpen && Boolean(pendingChoice?.followUp)
    selectedFollowUpId = pendingChoice?.followUp?.options.find(({ id }) => id === saved.selectedFollowUpId)?.id
    actionUsed = saved.actionUsed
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
    if (pendingMedia) refreshInteractiveState(mediaTimeMs)
  } else {
    const entry = startAt ? { ...startAt } : manifest.entry
    const entryNode = entry && findNode(entry)
    if (entry && entryNode) {
      enter(entry, entryNode)
      advance()
    } else {
      diagnostic = { code: 'missingEntry', ...(entry ? { target: entry } : {}) }
    }
  }

  return {
    view() {
      const localValues = current ? flowValues.get(current.flowId) : undefined
      return {
        current: current && { ...current },
        visitToken: current && { runId, visit: trail.length },
        trail: structuredClone(trail),
        globalValues: Object.fromEntries(globalValues),
        flowValues: localValues ? Object.fromEntries(localValues) : {},
        options: structuredClone(options),
        actions: structuredClone(actions),
        mediaTimeMs,
        pendingChoice: structuredClone(pendingChoice),
        ...(selectedFollowUpId !== undefined && { selectedFollowUpId }),
        pendingMedia: pendingMedia && { ...pendingMedia, ref: { ...pendingMedia.ref } },
        ...(visitChallenge && challengeVisibleAt(mediaTimeMs) && {
          challenge: {
              id: visitChallenge.config.id,
              kind: visitChallenge.config.kind,
              label: visitChallenge.config.label,
              open: visitChallenge.open,
              complete: visitChallenge.complete,
              attemptsRemaining: visitChallenge.attemptsRemaining,
              ...(visitChallenge.config.kind === 'unlock' && { digits: visitChallenge.config.digits }),
              ...(visitChallenge.outcome && { outcome: structuredClone(visitChallenge.outcome) }),
          },
        }),
        ending: pendingMedia ? undefined : ending,
        diagnostic: structuredClone(diagnostic),
      }
    },
    choose(edgeId, visit) {
      if (!visitMatches(visit) || pendingMedia || ending !== undefined) return false
      const edge = options.find(({ id }) => id === edgeId)
      if (!edge) return false
      if (follow(edge)) advance()
      return true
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
    dispatch(intent, ticket, timeMs) {
      if ('challengeId' in intent) return challengeActionResult(intent, ticket, timeMs)
      if (intent.type === 'respond') {
        if (!current || !ticketMatches(ticket)) return rejected('stale-media')
        if (selectedFollowUpId) return rejected('choice-locked')
        if (!followUpOpen) return rejected('choice-unavailable')
        const option = pendingChoice?.followUp?.options.find(({ id }) => id === intent.optionId)
        if (!option) return rejected('choice-unavailable')
        applyEffects(option.effects, scopeFor(current.flowId))
        selectedFollowUpId = option.id
        followUpOpen = false
        refreshInteractiveState(mediaTimeMs)
        return accepted()
      }
      return intent.type === 'trigger'
        ? triggerActionResult(intent.actionId, ticket, timeMs)
        : chooseMediaResult(intent.edgeId, ticket, timeMs)
    },
    checkpoint() {
      return {
        schemaVersion: 1,
        manifestSignature: manifestSignature(),
        rngState: random.state,
        globalValues: Object.fromEntries(globalValues),
        flowValues: Object.fromEntries(
          [...flowValues].map(([flowId, values]) => [flowId, Object.fromEntries(values)]),
        ),
        trail: structuredClone(trail),
        mediaPending: Boolean(pendingMedia),
        diagnostic: structuredClone(diagnostic),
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
        },
      }
    },
    completeMedia(ticket) {
      if (!ticketMatches(ticket) || visitChallenge?.open) return false
      const timed = Boolean(timedWindow || visitChallenge)
      const lockedChoice = pendingChoice
      pendingMedia = undefined
      timedWindow = undefined
      visitAction = undefined
      visitChallenge = undefined
      pendingChoice = undefined
      followUpOpen = false
      options = []
      actions = []
      if (timed && current) {
        const next = lockedChoice ?? nextContinuation(availableEdges(current))
        if (!next) {
          diagnostic = { code: 'noAvailableExit', source: current }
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
      challenge.open = false
      refreshInteractiveState(timeMs)
      return accepted()
    }
    if (challenge.complete) return rejected('challenge-complete')
    if (intent.type === 'open') {
      if (!windowOpenAt(challenge.config, timeMs)) return rejected('window-closed')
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
      const pity = draw.pity
      const pityValues = pity ? findValueScope(scopes, pity.variableId) : undefined
      const pityValue = pity && pityValues?.get(pity.variableId)
      const forcedId = pity && typeof pityValue === 'number' && pityValue >= pity.afterMisses ? pity.outcomeId : undefined
      const outcome = (forcedId && draw.outcomes.find(({ id }) => id === forcedId)) || pickDrawOutcome(draw, random)
      applyEffects(outcome.effects, scopes)
      if (pity && pityValues && typeof pityValue === 'number') {
        pityValues.set(pity.variableId, outcome.id === pity.outcomeId ? 0 : pityValue + 1)
      }
      challenge.complete = true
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
    challenge.attemptsRemaining -= 1
    const correct = `sha256:${sha256Hex(intent.value)}` === unlock.answerHash
    challenge.complete = correct || challenge.attemptsRemaining === 0
    applyEffects(correct ? unlock.successEffects : unlock.failureEffects, scopes)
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
    if (!timedWindow) return rejected('choice-unavailable')
    if (!windowOpenAt(timedWindow, timeMs)) return rejected('window-closed')
    const edge = availableEdges(current).find(({ id, kind }) => id === edgeId && kind === 'choice')
    if (!edge) return rejected('choice-unavailable')
    pendingChoice = edge
    refreshInteractiveState(timeMs)
    return accepted()
  }

  function triggerActionResult(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult {
    if (!current || !pendingMedia || !ticketMatches(ticket)) return rejected('stale-media')
    if (!validTime(timeMs)) return rejected('invalid-time')
    const action = visitAction
    if (!action || action.id !== actionId) return rejected('action-unavailable')
    if (actionUsed) return rejected('action-used')
    if (!windowOpenAt(action, timeMs)) return rejected('window-closed')
    if (!ruleMatches(action.rule, scopeFor(current.flowId))) return rejected('condition-not-met')
    applyEffects(action.effects, scopeFor(current.flowId))
    actionUsed = true
    refreshInteractiveState(timeMs)
    return accepted()
  }
}
