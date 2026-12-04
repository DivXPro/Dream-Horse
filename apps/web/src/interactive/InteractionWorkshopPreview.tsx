import { useEffect, useRef, useState } from 'react'
import { interactionPathParent, parseFilmManifest } from '@dreamloom/wrangler'
import type { FilmManifest, FilmPluginValue, FilmVariable } from '@dreamloom/wrangler'
import { createFilmPlayerView } from '@dreamloom/wrangler-player'
import type { FilmPlayerViewState, InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import '@dreamloom/wrangler-player/style.css'
import { ArrowClockwise } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import type { createInteractionCatalog } from './interaction-catalog.js'
import { useInteractionWorkshopLabels } from './interaction-workshop-labels.js'

type VariableValue = boolean | number
type VariableChange = { before: VariableValue; after: VariableValue }
type PreviewVariable = {
  key: string
  name: string
  value: VariableValue
  change?: VariableChange | undefined
}

type PreviewPhase = 'idle' | 'resolving' | 'playing' | 'paused' | 'awaitingInteraction' | 'responding' | 'settling' | 'ended' | 'failed'
type PreviewReport = {
  phase: PreviewPhase
  accepted: string[]
  route?: string | undefined
  variables: PreviewVariable[]
  pluginIssue?: FilmPlayerViewState['pluginIssue']
  fault?: string | undefined
}

type PreviewProps = Omit<ReturnType<typeof createInteractionCatalog>, 'list'> & {
  definition: InteractionComponentDefinition
  config: Record<string, FilmPluginValue>
}

function previewPhase({ film, mediaStatus, paused, followUp, pathChoices, settling, challengeHolding }: FilmPlayerViewState): PreviewPhase {
  if (mediaStatus === 'failed' || film?.diagnostic) return 'failed'
  if (followUp || (settling && pathChoices?.length)) return 'responding'
  if (settling || (challengeHolding && film?.challenge?.complete)) return 'settling'
  if (challengeHolding || film?.mediaEnded) return 'awaitingInteraction'
  if (film?.ending !== undefined || mediaStatus === 'ended') return 'ended'
  if (mediaStatus === 'resolving') return 'resolving'
  if (mediaStatus === 'idle') return 'idle'
  return paused ? 'paused' : 'playing'
}

function createPreviewReport(manifest: FilmManifest, publish: (report: PreviewReport) => void) {
  const values = new Map<string, VariableValue>()
  const changes = new Map<string, VariableChange>()
  const routes = new Map(manifest.flows.flatMap(({ edges }) => edges.map((edge) => [edge.id, edge] as const)))
  let previous: PreviewReport | undefined
  let previousVisit: number | undefined

  function readVariables(scope: string, variables: FilmVariable[], snapshot: Readonly<Record<string, VariableValue>>) {
    return variables.map(({ id, name, initial }) => {
      const key = JSON.stringify([scope, id])
      const before = values.get(key) ?? initial
      const value = snapshot[id] ?? initial
      if (value !== before) changes.set(key, { before, after: value })
      values.set(key, value)
      return { key, name, value, change: changes.get(key) }
    })
  }

  return (state: FilmPlayerViewState) => {
    const film = state.film
    if (!film) return
    const flow = manifest.flows.find(({ id }) => id === film.current?.flowId)
    const primary = film.pendingChoice
    const reply = primary?.followUp?.options.find(({ id }) => id === film.selectedFollowUpId)
    const outcome = film.challenge?.outcome
    const outcomeLabel = outcome?.kind === 'draw' ? outcome.label : outcome && film.challenge?.label
    const target = flow?.nodes.find(({ id }) => id === film.current?.nodeId)
    const selection = film.interactionPath
    const currentResults = selection ? [selection.label]
      : [primary?.label, reply?.label, outcomeLabel].filter((label): label is string => Boolean(label))
    if (selection) {
      const bindings = target?.interactionPlugin && 'pathBindings' in target.interactionPlugin
        ? target.interactionPlugin.pathBindings : undefined
      for (let parent = interactionPathParent(selection.path); parent; parent = interactionPathParent(parent)) {
        currentResults.unshift(bindings?.[parent]?.label ?? parent)
      }
    }
    const routeId = film.trail.at(-1)?.edgeId
    const edge = routeId && routes.get(routeId)
    const sameVisit = film.visitToken?.visit === previousVisit
    const fault = film.diagnostic?.code === 'invalidEffect'
      ? [film.diagnostic.variableId, film.diagnostic.edgeId, film.diagnostic.effectPath?.join('.')].filter(Boolean).join(' · ')
      : undefined
    const report: PreviewReport = {
      phase: previewPhase(state),
      accepted: currentResults.length ? currentResults
        : (sameVisit || film.ending !== undefined) ? previous?.accepted ?? [] : [],
      route: edge && target ? `${edge.label || edge.id} → ${target.name}` : previous?.route,
      variables: [
        ...readVariables('', manifest.variables, film.globalValues),
        ...(flow ? readVariables(flow.id, flow.variables, film.flowValues) : []),
      ],
      pluginIssue: state.pluginIssue,
      fault,
    }
    previousVisit = film.visitToken?.visit
    if (JSON.stringify(report) === JSON.stringify(previous)) return
    previous = report
    publish(report)
  }
}

function PreviewLog({ report }: { report: PreviewReport }) {
  const labels = useInteractionWorkshopLabels()
  const text = (value: VariableValue) => typeof value === 'boolean'
    ? value ? labels.yes : labels.no
    : String(value)
  return (
    <section aria-label={labels.report} className="min-w-0 space-y-4 rounded-xl border bg-card p-4">
      <h3 className="font-semibold">{labels.report}</h3>
      <dl className="space-y-3">
        <div>
          <dt className="text-xs text-muted-foreground">{labels.phase}</dt>
          <dd>{labels[report.phase]}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{labels.accepted}</dt>
          <dd>{report.accepted.length ? (
            <ul className="space-y-1">{report.accepted.map((result, index) => <li key={index}>{result}</li>)}</ul>
          ) : labels.emptyValue}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{labels.route}</dt>
          <dd>{report.route ?? labels.emptyValue}</dd>
        </div>
      </dl>
      {report.variables.length > 0 && (
        <div className="space-y-1.5 border-t pt-3">
          <h4 className="text-xs text-muted-foreground">{labels.variables}</h4>
          <dl className="space-y-1.5">
            {report.variables.map(({ key, name, value, change }) => (
              <div key={key} className="flex items-baseline justify-between gap-2">
                <dt>{name}</dt>
                <dd className="shrink-0 font-mono tabular-nums">
                  {change ? `${text(change.before)} → ${text(change.after)}` : text(value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {report.pluginIssue && <p role="alert" className="text-muted-foreground">{labels.pluginFailed}</p>}
      {report.fault !== undefined && <p role="alert" className="text-destructive">
        {labels.invalidEffect}{report.fault && ` · ${report.fault}`}
      </p>}
    </section>
  )
}

export function InteractionWorkshopPreview({ definition, config, pluginCatalog, install }: PreviewProps) {
  const labels = useInteractionWorkshopLabels()
  const stage = useRef<HTMLDivElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [report, setReport] = useState<PreviewReport>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const container = stage.current
    if (!container) return
    const abort = new AbortController()
    const { signal } = abort
    let dispose: (() => void) | undefined
    async function start(container: HTMLDivElement) {
      await install(definition, signal)
      const { manifestUrl, startAt, media } = definition.authoring.preview
      const response = await window.fetch(manifestUrl, { signal, redirect: 'error' })
      if (!response.ok) throw new Error('Sample manifest is unavailable.')
      const manifest = parseFilmManifest(await response.json())
      signal.throwIfAborted()
      const entry = manifest.flows.find(({ id }) => id === startAt.flowId)
        ?.nodes.find(({ id }) => id === startAt.nodeId)
      const ref = entry?.interactionPlugin
      if (!entry || ref?.id !== definition.id || ref.version !== definition.version) {
        throw new Error('Sample entry does not reference this component version.')
      }
      entry.interactionPlugin = { ...ref, config }
      const player = createFilmPlayerView({
        container, manifest, startAt, pluginCatalog, waitForPluginBeforeMedia: true,
        resolveMedia: (ref) => {
          const url = Object.hasOwn(media, ref) && media[ref]
          if (!url) throw new Error(`Missing sample media: ${ref}`)
          return url
        },
        labels: {
          start: labels.start, play: labels.play, pause: labels.pause, retry: labels.retryPlayback,
          controls: labels.controls, choices: labels.choices, followUpChoices: labels.followUpChoices,
          actions: labels.actions, mediaFailed: labels.mediaFailed, autoplayBlocked: labels.autoplayBlocked,
          selectedChoice: (choice) => choice ? `${labels.selected} · ${choice}` : labels.selected,
        },
      })
      const unsubscribe = player.subscribe(createPreviewReport(manifest, setReport))
      dispose = () => {
        unsubscribe()
        player.dispose()
      }
      player.start()
    }
    void start(container).catch(() => {
      if (signal.aborted) return
      dispose?.()
      setFailed(true)
    })
    return () => {
      abort.abort()
      dispose?.()
    }
  }, [attempt, config, definition, install, labels, pluginCatalog])

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-3">
        <div ref={stage} hidden={failed} className="overflow-hidden rounded-xl bg-black text-white
          [--wrangler-control-color:white] [&_.wrangler-controls]:px-3 [&_.wrangler-stage]:aspect-video" />
        {failed ? (
          <div className="space-y-2">
            <p role="alert" className="text-destructive">{labels.previewFailed}</p>
            <Button variant="outline" onClick={() => { setFailed(false); setAttempt((current) => current + 1) }}>
              {labels.retry}
            </Button>
          </div>
        ) : report ? (
          <Button variant="outline" size="sm" onClick={() => { setReport(undefined); setAttempt((current) => current + 1) }}>
            <ArrowClockwise aria-hidden />{labels.restart}
          </Button>
        ) : <p role="status" className="text-muted-foreground">{labels.previewLoading}</p>}
      </div>
      {report && !failed && <PreviewLog report={report} />}
    </div>
  )
}
