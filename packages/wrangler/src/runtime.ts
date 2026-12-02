import { isFilmFallback, parseFilmManifest } from './manifest.js'
import type {
  FilmAction,
  FilmCheck,
  FilmChoiceWindow,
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
export type TrailEntry = { ref: NodeRef; visit: number; edgeId?: string }

export type FilmInteractionIntent =
  | { type: 'choose'; edgeId: string }
  | { type: 'trigger'; actionId: string }

export type FilmInteractionRejection =
  | 'stale-media'
  | 'invalid-time'
  | 'window-closed'
  | 'action-unavailable'
  | 'condition-not-met'
  | 'action-used'
  | 'choice-unavailable'
  | 'choice-locked'

export type FilmInteractionResult =
  | { accepted: true }
  | { accepted: false; reason: FilmInteractionRejection }

export type FilmDiagnostic =
  | { code: 'missingEntry'; target?: NodeRef }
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
  pendingMedia: MediaTicket | undefined
  ending: string | undefined
  diagnostic: FilmDiagnostic | undefined
}

export type FilmPlayer = {
  view(): FilmPlayerSnapshot
  choose(edgeId: string, visit: VisitToken): boolean
  updateMediaTime(ticket: MediaTicket, timeMs: number): boolean
  chooseMedia(edgeId: string, ticket: MediaTicket, timeMs: number): boolean
  triggerAction(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  dispatch(intent: FilmInteractionIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  completeMedia(ticket: MediaTicket): boolean
}

type Values = Map<string, FilmVariable['initial']>
type Scopes = readonly Values[]

const MAX_AUTOMATIC_STEPS = 100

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

export function createFilmPlayer(
  source: FilmManifestV1,
  { startAt }: { startAt?: NodeRef } = {},
): FilmPlayer {
  const manifest = parseFilmManifest(source)
  const runId = Symbol('film-player-run')
  const globalValues = valuesOf(manifest.variables)
  const flowValues = new Map(manifest.flows.map((flow) => [flow.id, valuesOf(flow.variables)]))
  const trail: TrailEntry[] = []
  let current: NodeRef | undefined
  let pendingMedia: MediaTicket | undefined
  let ending: string | undefined
  let diagnostic: FilmDiagnostic | undefined
  let options: FilmEdge[] = []
  let actions: FilmAction[] = []
  let timedWindow: FilmChoiceWindow | undefined
  let visitAction: FilmAction | undefined
  let pendingChoice: FilmEdge | undefined
  let actionUsed = false
  let mediaTimeMs = 0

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
    pendingMedia = node.media
      ? {
          runId,
          kind: 'video',
          ref: current,
          visit,
          ...(node.media.ref === undefined ? {} : { mediaRef: node.media.ref }),
        }
      : undefined
    timedWindow = pendingMedia && ending === undefined ? node.choiceWindow : undefined
    visitAction = pendingMedia && ending === undefined ? node.action : undefined
    pendingChoice = undefined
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

  function refreshInteractiveState(timeMs: number): boolean {
    mediaTimeMs = timeMs
    const availableOptions = current && timedWindow && !pendingChoice && windowOpenAt(timedWindow, timeMs)
      ? availableEdges(current).filter(({ kind }) => kind === 'choice')
      : []
    const currentAction = availableActionAt(timeMs)
    const availableActions = currentAction ? [currentAction] : []
    const changed = !sameIds(options, availableOptions) || !sameIds(actions, availableActions)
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

  const entry = startAt ? { ...startAt } : manifest.entry
  const entryNode = entry && findNode(entry)
  if (entry && entryNode) {
    enter(entry, entryNode)
    advance()
  } else {
    diagnostic = { code: 'missingEntry', ...(entry ? { target: entry } : {}) }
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
        pendingMedia: pendingMedia && { ...pendingMedia, ref: { ...pendingMedia.ref } },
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
    dispatch(intent, ticket, timeMs) {
      return intent.type === 'trigger'
        ? triggerActionResult(intent.actionId, ticket, timeMs)
        : chooseMediaResult(intent.edgeId, ticket, timeMs)
    },
    completeMedia(ticket) {
      if (!ticketMatches(ticket)) return false
      const timed = Boolean(timedWindow)
      const lockedChoice = pendingChoice
      pendingMedia = undefined
      timedWindow = undefined
      visitAction = undefined
      pendingChoice = undefined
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
