import { useState, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, CaretDown, FilmSlate, Plus } from '@phosphor-icons/react'
import { INTERACTIVE_SCRIPT_ID, InteractiveChoiceWindowSchema, isInteractiveFallback } from '@dreamloom/script-core'
import type { InteractiveChoiceWindow, InteractiveEdge, InteractiveFlow, InteractiveNode, InteractiveProject, NodeRef, SceneProjection } from '@dreamloom/script-core'
import { ScriptEditor } from '@dreamloom/script-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SceneScriptPreview } from '../components/SceneScriptDialog.js'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { buildHash } from '../router.js'
import { InteractiveVideoField } from './InteractiveVideoField.js'
import { InteractiveEdgeRuleEditor, InteractiveEffectsEditor } from './InteractiveRules.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import { describeInteractiveEffects, describeInteractiveRule, useInteractiveLabels } from './interactive-labels.js'

function EditableTitle({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <h2 aria-label={value} className="min-w-0">
      <Input key={value} aria-label={label} defaultValue={value} spellCheck={false}
        className="h-9 w-full min-w-0 rounded-lg border-transparent bg-transparent! px-2 text-base font-semibold shadow-none hover:bg-muted/65! focus-visible:bg-background! focus-visible:ring-0"
        onBlur={(event) => {
          const next = event.currentTarget.value.trim()
          if (next && next !== value) onChange(next)
          else event.currentTarget.value = value
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') event.currentTarget.value = value
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
        }} />
    </h2>
  )
}

function TextField({ label, value, onChange }: {
  label: string; value: string; onChange: (value: string) => void
}) {
  return (
    <label className="grid gap-1 text-xs font-medium">
      {label}
      <Input key={value} defaultValue={value} onBlur={(event) => {
        const next = event.target.value.trim()
        if (next !== value) onChange(next)
        else event.target.value = value
      }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
    </label>
  )
}

function SceneEditorLink({ node, scene, previousScene }: {
  node: InteractiveNode
  scene: SceneProjection | undefined
  previousScene: SceneProjection | null
}) {
  const { session, entityStore } = useAppRuntime()
  const labels = useInteractiveLabels()
  const [open, setOpen] = useState(false)
  const format = session.getPreferredFormat()
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div className="relative h-[172px] overflow-hidden rounded-lg border bg-card">
        {scene && (scene.blockIds.length > 1 || scene.headingText || scene.setName || scene.timeOfDay) ? (
          <div aria-hidden="true" inert className="h-full origin-top-left overflow-hidden [zoom:0.68]">
            <SceneScriptPreview scene={scene} previousScene={previousScene} format={format} />
          </div>
        ) : (
          <span aria-hidden="true" className="absolute inset-0 grid place-items-center px-4 text-center text-xs text-muted-foreground">
            {labels.emptyScript}
          </span>
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-t from-card to-transparent" />
        <DialogTrigger render={<button type="button" aria-label={labels.editScript}
          className="absolute inset-0 flex w-full items-end justify-end rounded-lg p-2 text-xs font-medium text-primary hover:ring-1 hover:ring-inset hover:ring-primary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary" />}>
          <span className="inline-flex items-center gap-1">{labels.editScript} <ArrowUpRight aria-hidden /></span>
        </DialogTrigger>
      </div>
      <DialogContent className="flex h-[min(48rem,calc(100dvh-2rem))] w-[calc(100dvw-2rem)] max-w-[54rem] flex-col gap-0 overflow-hidden p-0">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3">
          <div className="min-w-0">
            <DialogTitle className="truncate">{node.name}</DialogTitle>
            <DialogDescription className="sr-only">{labels.editScript}</DialogDescription>
          </div>
          <DialogClose size="sm">{labels.done}</DialogClose>
        </div>
        {open && (
          <div className="min-h-0 flex-1 overflow-auto">
            <ScriptEditor session={session} episodeId={INTERACTIVE_SCRIPT_ID} sceneId={node.sceneId}
              entityDictionary={entityStore} format={format} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

type NodeProps = {
  project: InteractiveProject
  flow: InteractiveFlow
  node: InteractiveNode
  scene: SceneProjection | undefined
  previousScene: SceneProjection | null
  onUpdate: (patch: Partial<InteractiveNode>) => void
  onAddEdge: (target: NodeRef, kind: InteractiveEdge['kind']) => void
  onDefaultRoute: (target: NodeRef) => void
  onEdge: (edge: InteractiveEdge) => void
}

const targetValue = (ref: NodeRef) => JSON.stringify([ref.flowId, ref.nodeId])
function TargetSelect({ project, value, onChange, label, placeholder }: {
  project: InteractiveProject; value: string | null; onChange: (target: NodeRef) => void
  label?: string; placeholder?: string
}) {
  const labels = useInteractiveLabels()
  const groups = project.flows.filter(({ nodes }) => nodes.length > 0).map((flow) => ({
    id: flow.id,
    label: flow.name,
    options: flow.nodes.map((node, index) => ({
      value: targetValue({ flowId: flow.id, nodeId: node.id }),
      label: `${String(index + 1).padStart(2, '0')} · ${node.name}`,
    })),
  }))
  const missing = value !== null && !resolveTarget(project, value)
  return (
    <InteractiveSelect label={label ?? labels.target} value={value} groups={groups}
      options={missing ? [{ value, label: labels.missingTarget }] : []}
      placeholder={placeholder ?? labels.target} invalid={missing}
      onChange={(next) => {
        const target = resolveTarget(project, next)
        if (target) onChange(target)
      }} />
  )
}

function RouteKindSelect({ value, onChange }: { value: InteractiveEdge['kind']; onChange: (kind: InteractiveEdge['kind']) => void }) {
  const labels = useInteractiveLabels()
  return <InteractiveSelect label={labels.routeType} value={value} onChange={onChange}
    options={[{ value: 'choice', label: labels.choose }, { value: 'continue', label: labels.continue }]} />
}

function resolveTarget(project: InteractiveProject, value: string): NodeRef | undefined {
  for (const flow of project.flows) {
    const node = flow.nodes.find(({ id }) => targetValue({ flowId: flow.id, nodeId: id }) === value)
    if (node) return { flowId: flow.id, nodeId: node.id }
  }
  return undefined
}

function AddConnection({ project, onAdd }: {
  project: InteractiveProject
  onAdd: (target: NodeRef, kind: InteractiveEdge['kind']) => void
}) {
  const labels = useInteractiveLabels()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<NodeRef | null>(null)
  const [kind, setKind] = useState<InteractiveEdge['kind']>('choice')
  if (!open) {
    return <Button type="button" variant="ghost" size="sm" className="justify-self-start text-muted-foreground"
      onClick={() => {
        setTarget(null)
        setKind('choice')
        setOpen(true)
      }}><Plus />{labels.addRoute}</Button>
  }
  return (
    <form className="grid gap-2 rounded-lg border p-2" onSubmit={(event) => {
      event.preventDefault()
      if (target) onAdd(target, kind)
    }}>
      <TargetSelect project={project} value={target ? targetValue(target) : null} onChange={setTarget} />
      <RouteKindSelect value={kind} onChange={setKind} />
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
        <Button type="submit" size="sm" disabled={!target}>{labels.addRoute}</Button>
      </div>
    </form>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="grid min-w-0 gap-2"><h3 className="text-xs font-medium text-muted-foreground">{title}</h3>{children}</section>
}

function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)] items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function Disclosure({ label, summary, children }: { label: string; summary: string; children: ReactNode }) {
  return (
    <details className="group/disclosure min-w-0 rounded-lg border border-border/75 open:bg-muted/20">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 font-medium">{label}</span>
        <span className="min-w-0 flex-1 truncate text-right text-muted-foreground" title={summary}>{summary}</span>
        <CaretDown aria-hidden className="size-3 shrink-0 text-muted-foreground group-open/disclosure:rotate-180" />
      </summary>
      <div className="border-t border-border/75 p-2.5">{children}</div>
    </details>
  )
}

function VideoChoiceSettings({ project, window, outgoing, onWindowChange, onDefaultRoute }: {
  project: InteractiveProject
  window: InteractiveChoiceWindow | undefined
  outgoing: InteractiveEdge[]
  onWindowChange: (window: InteractiveChoiceWindow | undefined) => void
  onDefaultRoute: (target: NodeRef) => void
}) {
  const labels = useInteractiveLabels()
  const [invalidTime, setInvalidTime] = useState(false)
  const defaults = outgoing.filter(isInteractiveFallback)
  const fallback = defaults[0]

  return (
    <div className="grid gap-2">
      <PropertyRow label={labels.choiceTiming}>
        <InteractiveSelect label={labels.choiceTiming} value={window ? 'during' : 'end'}
          options={[{ value: 'end', label: labels.atVideoEnd }, { value: 'during', label: labels.duringVideo }]}
          onChange={(value) => {
            setInvalidTime(false)
            onWindowChange(value === 'during' ? { openAtMs: 1000 } : undefined)
          }} />
      </PropertyRow>
      {window && (
        <>
          <PropertyRow label={labels.openAtSeconds}>
            <Input key={window.openAtMs} aria-label={labels.openAtSeconds} aria-invalid={invalidTime || undefined}
              type="number" min={0} step="any" defaultValue={String(window.openAtMs / 1000)} inputMode="decimal"
              onChange={() => setInvalidTime(false)}
              onBlur={(event) => {
                const input = event.currentTarget
                const seconds = input.valueAsNumber
                const result = InteractiveChoiceWindowSchema.safeParse({ ...window, openAtMs: Math.round(seconds * 1000) })
                setInvalidTime(seconds < 0 || !result.success)
                if (seconds < 0 || !result.success) return
                input.value = String(result.data.openAtMs / 1000)
                if (result.data.openAtMs !== window.openAtMs) onWindowChange(result.data)
              }}
              onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
          </PropertyRow>
          {invalidTime && <p role="alert" className="text-xs text-destructive">{labels.invalidChoiceTime}</p>}
          {defaults.length > 1 ? (
            <p role="status" className="text-xs text-destructive">{labels.multipleDefaultRoutes}</p>
          ) : (
            <>
              <PropertyRow label={labels.defaultRoute}>
                <TargetSelect project={project} value={fallback ? targetValue(fallback.to) : null}
                  label={labels.defaultRoute} placeholder={labels.pickDefaultRoute} onChange={onDefaultRoute} />
              </PropertyRow>
              {!fallback && <p role="status" className="text-xs text-muted-foreground">{labels.noDefaultRoute}</p>}
            </>
          )}
        </>
      )}
    </div>
  )
}

export function InteractiveNodeInspector({ project, flow, node, scene, previousScene, onUpdate, onAddEdge, onDefaultRoute, onEdge }: NodeProps) {
  const { dramaId, session } = useAppRuntime()
  const labels = useInteractiveLabels()
  const targetRef = { flowId: flow.id, nodeId: node.id }
  const outgoing = flow.edges.filter(({ from }) => from.nodeId === node.id)
  const incoming = project.flows.flatMap(({ edges }) => edges).filter(({ to }) => to.flowId === flow.id && to.nodeId === node.id)
  const variables = { global: project.variables, local: flow.variables }
  const choiceStyles = [
    { value: 'list' as const, label: labels.list },
    { value: 'subtitle' as const, label: labels.subtitle },
    { value: 'cards' as const, label: labels.cards },
  ]
  const shots = session.getShotsByScene(node.sceneId)
  const storyboard = buildHash({ name: 'storyboard', dramaId, nodeRef: targetRef })
  return (
    <div className="grid min-w-0 gap-4">
      <header className="-mx-2">
        <EditableTitle label={labels.nodeName} value={node.name} onChange={(name) => onUpdate({ name })} />
      </header>
      <Section title={labels.script}>
        <SceneEditorLink node={node} scene={scene} previousScene={previousScene} />
      </Section>
      <div className="grid gap-2">
        <PropertyRow label={labels.playType}>
          <InteractiveSelect label={labels.playType} value={node.media?.kind ?? 'text'}
            options={[{ value: 'text', label: labels.scriptType }, { value: 'video', label: labels.video }]}
            onChange={(value) => onUpdate({ media: value === 'video' ? { kind: 'video' } : undefined })} />
        </PropertyRow>
        {node.media?.kind === 'video' && (
          <>
            <a href={storyboard} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <FilmSlate data-icon="inline-start" />{labels.openStoryboard}
              <span className="text-muted-foreground">{shots.length}</span>
            </a>
            <InteractiveVideoField node={node} onChange={(media) => onUpdate({ media })} />
            {node.ending === undefined && <VideoChoiceSettings project={project} window={node.choiceWindow}
              outgoing={outgoing} onWindowChange={(choiceWindow) => onUpdate({ choiceWindow })} onDefaultRoute={onDefaultRoute} />}
          </>
        )}
      </div>
      <Section title={labels.outgoing}>
        {outgoing.map((edge) => (
          <Button key={edge.id} type="button" variant="ghost" size="sm" className="min-w-0 justify-start"
            onClick={() => onEdge(edge)}>
            <ArrowRight className="text-muted-foreground" /><span className="truncate">{edge.label}</span>
          </Button>
        ))}
        <AddConnection project={project} onAdd={onAddEdge} />
      </Section>
      {incoming.length > 0 && (
        <Section title={labels.incoming}>
          {incoming.map((edge) => (
            <Button key={JSON.stringify([edge.from.flowId, edge.id])} type="button" variant="ghost" size="sm"
              className="min-w-0 justify-start" onClick={() => onEdge(edge)}><span className="truncate">{edge.label}</span></Button>
          ))}
        </Section>
      )}
      <Disclosure label={labels.enterEffects} summary={describeInteractiveEffects(node.effects, [...variables.global, ...variables.local], labels) || labels.none}>
        <InteractiveEffectsEditor variables={variables} effects={node.effects ?? []} onChange={(effects) => onUpdate({ effects })} />
      </Disclosure>
      {outgoing.some(({ kind }) => kind === 'choice') && (
        <Disclosure label={labels.displayChoice} summary={choiceStyles.find(({ value }) => value === (node.choiceStyle ?? 'list'))?.label ?? labels.list}>
          <div className="grid gap-2">
            <InteractiveSelect label={labels.displayChoice} value={node.choiceStyle ?? 'list'} options={choiceStyles}
              onChange={(choiceStyle) => onUpdate({ choiceStyle })} />
            <TextField label={labels.prompt} value={node.prompt ?? ''} onChange={(prompt) => onUpdate({ prompt: prompt || undefined })} />
          </div>
        </Disclosure>
      )}
      <Disclosure label={labels.ending} summary={node.ending || labels.none}>
        <TextField label={labels.endingName} value={node.ending ?? ''} onChange={(ending) => onUpdate({ ending: ending || undefined })} />
      </Disclosure>
    </div>
  )
}

export function InteractiveEdgeInspector({ project, flow, edge, onUpdate, onReorder, onDelete, onTarget }: {
  project: InteractiveProject; flow: InteractiveFlow; edge: InteractiveEdge
  onUpdate: (edge: InteractiveEdge) => void
  onReorder: (edgeIds: string[]) => void
  onDelete: () => void
  onTarget: (target: NodeRef) => void
}) {
  const labels = useInteractiveLabels()
  const variables = { global: project.variables, local: flow.variables }
  const ordered = flow.edges.filter(({ from }) => from.nodeId === edge.from.nodeId)
  const continuations = ordered.filter(({ kind }) => kind === 'continue')
  const fallbackIndex = continuations.findIndex(isInteractiveFallback)
  const fallbackOutOfOrder = fallbackIndex >= 0 && fallbackIndex !== continuations.length - 1
  const index = ordered.findIndex(({ id }) => id === edge.id)
  const target = targetValue(edge.to)
  const hasTarget = Boolean(resolveTarget(project, target))
  const sourceName = flow.nodes.find(({ id }) => id === edge.from.nodeId)?.name
  const summary = describeInteractiveRule(edge.rule, [...project.variables, ...flow.variables], labels)
  function move(offset: number) {
    const ids = ordered.map(({ id }) => id)
    const other = ids[index + offset]
    if (!other) return
    ids[index] = other
    ids[index + offset] = edge.id
    onReorder(ids)
  }
  return (
    <div className="grid min-w-0 gap-4">
      <header className="-mx-2">
        <EditableTitle label={labels.routeName} value={edge.label} onChange={(label) => onUpdate({ ...edge, label })} />
      </header>
      <div className="grid gap-2">
        <PropertyRow label={labels.routeType}>
          <RouteKindSelect value={edge.kind} onChange={(kind) => onUpdate({ ...edge, kind })} />
        </PropertyRow>
        <PropertyRow label={labels.target}>
          <div className="flex min-w-0 items-center gap-1">
            <TargetSelect project={project} value={target} onChange={(to) => onUpdate({ ...edge, to })} />
            <Button type="button" variant="ghost" size="icon-xs" aria-label={labels.locateTarget} title={labels.locateTarget}
              disabled={!hasTarget} onClick={() => onTarget(edge.to)}><ArrowUpRight aria-hidden /></Button>
          </div>
        </PropertyRow>
        {sourceName && <p className="truncate text-xs text-muted-foreground">{labels.fromNode} {sourceName}</p>}
      </div>
      {ordered.length > 1 && (
        <PropertyRow label={edge.kind === 'choice' ? labels.choiceOrder : labels.priority}>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums text-muted-foreground">{index + 1} / {ordered.length}</span>
            <Button type="button" variant="outline" size="xs" disabled={index <= 0} onClick={() => move(-1)}>{labels.earlier}</Button>
            <Button type="button" variant="outline" size="xs" disabled={index >= ordered.length - 1} onClick={() => move(1)}>{labels.later}</Button>
          </div>
        </PropertyRow>
      )}
      {fallbackOutOfOrder && <p role="status" className="text-xs text-destructive">{labels.fallbackOrder}</p>}
      <Disclosure label={labels.rule} summary={summary || (isInteractiveFallback(edge) ? labels.fallback : labels.none)}>
        <InteractiveEdgeRuleEditor variables={variables} rule={edge.rule} onChange={(rule) => onUpdate({ ...edge, rule })} />
      </Disclosure>
      <Disclosure label={labels.effects} summary={describeInteractiveEffects(edge.effects, [...variables.global, ...variables.local], labels) || labels.none}>
        <InteractiveEffectsEditor variables={variables} effects={edge.effects ?? []} onChange={(effects) => onUpdate({ ...edge, effects })} />
      </Disclosure>
      <div className="flex justify-end border-t pt-2">
        <Button type="button" variant="ghost" size="xs" className="text-destructive hover:text-destructive" onClick={onDelete}>{labels.deleteEdge}</Button>
      </div>
    </div>
  )
}
