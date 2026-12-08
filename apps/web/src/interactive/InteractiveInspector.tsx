import { useCallback, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, CaretDown, ChatCircleDots, Plus, TextAlignCenter, TextAlignLeft, X } from '@phosphor-icons/react'
import { createId, INTERACTIVE_SCRIPT_ID, InteractiveActionSchema, InteractiveChoiceWindowSchema, isInteractiveFallback, isInteractiveSceneNode, matchesNodeRef, resolveInteractiveSceneRef } from '@dreamloom/script-core'
import type { InteractiveAction, InteractiveChoiceWindow, InteractiveEdge, InteractiveEffect, InteractiveFlow, InteractiveGraphNode, InteractiveJumpNode, InteractiveNode, InteractivePluginRef, InteractiveProject, InteractiveResultRef, InteractiveTemplate, NodeRef, SceneProjection, ScriptNode } from '@dreamloom/script-core'
import { ScriptEditor, selectBlockRanges } from '@dreamloom/script-react'
import type { Editor } from '@tiptap/core'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Input } from '@/components/ui/input'
import { SegmentedTabs } from '@/components/SegmentedTabs'
import { cn } from '@/lib/utils'
import { registerAgentDock, type AgentPanelVisibility } from '../agent/dock.js'
import { clearSelectionContext } from '../agent/selection-context.js'
import { SceneScriptPreview } from '../components/SceneScriptDialog.js'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { clearSelectionRequest, useSelectionRequest } from '../views/selection-request.js'
import { useSelectionRewrite } from '../views/useSelectionRewrite.js'
import { InteractiveChallengeEditor, InteractivePasswordField, type RenderResultTarget } from './InteractiveChallengeEditor.js'
import { InteractiveFollowUpEditor } from './InteractiveFollowUpEditor.js'
import { createInteractivePluginDraft, InteractivePluginSettings } from './InteractivePluginSettings.js'
import { InteractiveComponentPicker, InteractiveComponentPreview, type InteractiveComponentPreset } from './InteractiveComponentPicker.js'
import { InteractiveVideoField } from './InteractiveVideoField.js'
import { getPityVariableIds, InteractiveEdgeRuleEditor, InteractiveEffectsEditor, type InteractiveVariableGroups } from './InteractiveRules.js'
import { InteractionPlacementEditor } from './InteractionPlacementEditor.js'
import { InteractiveSelect } from './InteractiveSelect.js'
import { useInteractionComponents } from './interaction-catalog.js'
import { interactiveResultRoutes } from './interactive-graph.js'
import { describeInteractiveEdge, describeInteractiveEffects, describeInteractiveRule, useInteractiveLabels } from './interactive-labels.js'

const scriptControlClass = 'max-sm:size-9 bg-white/20 text-white hover:bg-white/35 hover:text-white dark:hover:bg-white/35'
const scriptFormats = [
  { format: 'hollywood', label: 'script.infoPanel.hollywood', Icon: TextAlignCenter },
  { format: 'asian', label: 'script.infoPanel.asian', Icon: TextAlignLeft },
] as const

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
    <PropertyRow label={label}>
      <Input key={value} aria-label={label} defaultValue={value} onBlur={(event) => {
        const next = event.target.value.trim()
        if (next !== value) onChange(next)
        else event.target.value = value
      }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
    </PropertyRow>
  )
}

function SceneEditorLink({ flowId, node, scene, sceneBlocks, previousScene }: {
  flowId: string
  node: InteractiveNode
  scene: SceneProjection | undefined
  sceneBlocks: readonly ScriptNode[] | undefined
  previousScene: SceneProjection | null
}) {
  const { session, entityStore } = useAppRuntime()
  const labels = useInteractiveLabels()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [agentVisibility, setAgentVisibility] = useState<AgentPanelVisibility>('unopened')
  const [pane, setPane] = useState<'script' | 'agent'>('script')
  const [dockElement, setDockElement] = useState<HTMLElement | null>(null)
  const agentPaneId = useId()
  const agentButtonRef = useRef<HTMLButtonElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const selectionRequest = useSelectionRequest()
  const agentOpen = agentVisibility === 'open'
  const scriptVisible = !agentOpen || pane === 'script'
  const format = session.getPreferredFormat()
  const hasSceneContent = scene && (
    scene.headingText.trim() || scene.setId || scene.timeOfDay.trim() || scene.omitted ||
    sceneBlocks?.some((block) => block.type === 'action'
      ? Boolean(block.text.trim() || block.mentions?.length)
      : block.type !== 'sceneHeading')
  )

  const setAgentOpen = useCallback((next: boolean) => {
    setAgentVisibility(next ? 'open' : 'minimized')
    setPane(next ? 'agent' : 'script')
    if (!next) agentButtonRef.current?.focus()
  }, [])

  useLayoutEffect(() => {
    if (!open || !dockElement) return
    return registerAgentDock({
      element: dockElement, nodeRef: { flowId, nodeId: node.id },
      visibility: agentVisibility, onOpenChange: setAgentOpen,
    })
  }, [open, dockElement, flowId, node.id, agentVisibility, setAgentOpen])

  useLayoutEffect(() => {
    if (open) return clearSelectionContext
  }, [open])

  useLayoutEffect(() => {
    const editor = editorRef.current
    if (!open || !editor || editor.isDestroyed || selectionRequest?.episodeId !== INTERACTIVE_SCRIPT_ID) return
    const { anchors } = selectionRequest
    if (scene && anchors.length > 0 && anchors.every(({ blockId }) => scene.blockIds.includes(blockId))) {
      if (!scriptVisible) {
        setPane('script')
        return
      }
      selectBlockRanges(editor, anchors)
    }
    clearSelectionRequest()
  }, [open, scene, scriptVisible, selectionRequest])

  const openNodeAgent = useCallback(() => {
    setAgentOpen(true)
    agentButtonRef.current?.focus()
  }, [setAgentOpen])
  const rewrite = useSelectionRewrite({
    editorRef,
    episodeId: INTERACTIVE_SCRIPT_ID,
    sceneId: node.sceneId,
    enabled: open,
    onOpenAgent: openNodeAgent,
  })

  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next)
      if (!next) {
        setAgentVisibility('unopened')
        setPane('script')
      }
    }}>
      <div className="relative h-24 overflow-hidden rounded-lg border bg-card">
        {scene && hasSceneContent ? (
          <div aria-hidden="true" inert className="dl-node-script-preview">
            <SceneScriptPreview scene={scene} previousScene={previousScene} format={format} compact />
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
      <DialogContent
        data-agent-open={agentOpen}
        overlayClassName="bg-black/80 duration-200 supports-backdrop-filter:backdrop-blur-none motion-reduce:animate-none"
        className="dl-node-script-dialog inset-0! m-auto flex h-[min(48rem,calc(100dvh-2rem))] w-[calc(100dvw-2rem)] max-w-[55rem] translate-none! transform-none! flex-col gap-2 rounded-none bg-transparent p-0 ring-0 duration-200 motion-reduce:animate-none"
      >
        <DialogTitle className="sr-only">{node.name}</DialogTitle>
        <DialogDescription className="sr-only">{labels.editScript}</DialogDescription>
        {agentOpen && (
          <SegmentedTabs className="self-center xl:hidden" listClassName="h-8" triggerClassName="px-3 text-xs"
            options={[
              { key: 'script', label: t('script.view.script') },
              { key: 'agent', label: labels.agent },
            ]}
            value={pane} onChange={setPane} />
        )}
        {open && (
          <div className="flex min-h-0 flex-1">
            <div className="dl-node-script-surface flex min-w-0 flex-1 overflow-clip rounded-agent-panel">
              <div className={cn('min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain [scrollbar-width:thin]',
                !scriptVisible && 'hidden xl:block')}>
                {rewrite.overlay}
                <ScriptEditor session={session} episodeId={INTERACTIVE_SCRIPT_ID} sceneId={node.sceneId}
                  entityDictionary={entityStore} format={format} editorRef={editorRef}
                  onSelectionAction={rewrite.onSelectionAction} diff={rewrite.diff} />
              </div>
              <div className={cn('dl-node-agent-drawer min-w-0 flex-1 xl:block xl:flex-none',
                (!agentOpen || pane === 'script') && 'hidden')}>
                <aside id={agentPaneId} ref={setDockElement} aria-label={labels.agent}
                  aria-hidden={!agentOpen} inert={!agentOpen}
                  className="dl-node-agent-pane h-full overflow-hidden bg-card" />
              </div>
            </div>
            <div role="group" aria-label={labels.scriptTools} className="order-last ms-2 flex shrink-0 flex-col gap-2 sm:ms-3 xl:order-none">
              <div className={cn('flex flex-col gap-2', !scriptVisible && 'hidden xl:flex')}>
                {scriptFormats.map(({ format: option, label, Icon }) => (
                  <IconTooltipButton key={label} label={t(label)} side="left" size="icon-xl"
                    className={cn(scriptControlClass, 'aria-pressed:bg-white/45 aria-pressed:hover:bg-white/50 dark:aria-pressed:hover:bg-white/50')}
                    aria-pressed={format === option} onClick={() => session.setPreferredFormat(option)}>
                    <Icon aria-hidden />
                  </IconTooltipButton>
                ))}
              </div>
              <IconTooltipButton ref={agentButtonRef} label={labels.agent} side="left" size="icon-xl"
                className={cn(scriptControlClass, 'aria-expanded:bg-white/45 aria-expanded:text-white aria-expanded:hover:bg-white/50 dark:aria-expanded:bg-white/45 dark:aria-expanded:hover:bg-white/50')}
                aria-expanded={agentOpen} aria-controls={agentPaneId} onClick={() => setAgentOpen(!agentOpen)}>
                <ChatCircleDots aria-hidden />
              </IconTooltipButton>
              <DialogClose render={
                <IconTooltipButton label={labels.done} side="left" size="icon-xl" className={scriptControlClass}>
                  <X aria-hidden />
                </IconTooltipButton>
              } />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

type PrimaryRouteKind = Exclude<InteractiveEdge['kind'], 'result'>
type SetResultTarget = (result: InteractiveResultRef, target: NodeRef | undefined) => void

type NodeProps = {
  project: InteractiveProject
  flow: InteractiveFlow
  node: InteractiveNode
  scene: SceneProjection | undefined
  sceneBlocks: readonly ScriptNode[] | undefined
  previousScene: SceneProjection | null
  onUpdate: (patch: Partial<InteractiveNode>) => void
  onAddEdge: (target: NodeRef, kind: PrimaryRouteKind) => void
  onDefaultRoute: (target: NodeRef) => void
  onResultTarget: SetResultTarget
  onEdge: (edge: InteractiveEdge) => void
  onEdgeMenu: (event: MouseEvent, edge: InteractiveEdge) => void
}

const targetValue = (ref: NodeRef) => JSON.stringify([ref.flowId, ref.nodeId])
export function TargetSelect({ project, target, onChange, label, placeholder, sceneOnly, otherThanFlowId }: {
  project: InteractiveProject; target: NodeRef | null; onChange: (target: NodeRef) => void
  label?: string; placeholder?: string
  sceneOnly?: boolean | undefined; otherThanFlowId?: string | undefined
}) {
  const labels = useInteractiveLabels()
  const targets = new Map<string, NodeRef>()
  const groups = project.flows.filter(({ id }) => id !== otherThanFlowId).map((flow) => ({
    id: flow.id,
    label: flow.name,
    options: flow.nodes.flatMap((node, index) => {
      if ((sceneOnly && !isInteractiveSceneNode(node)) ||
          (node.jumpTarget && !resolveInteractiveSceneRef(project, { flowId: flow.id, nodeId: node.id }))) return []
      const ref = { flowId: flow.id, nodeId: node.id }
      const value = targetValue(ref)
      targets.set(value, ref)
      return [{
        value,
        label: `${String(index + 1).padStart(2, '0')} · ${node.name}${node.jumpTarget ? ` · ${labels.jumpNode}` : ''}`,
      }]
    }),
  })).filter(({ options }) => options.length > 0)
  const value = target ? targetValue(target) : null
  const missing = value !== null && !targets.has(value)
  return (
    <InteractiveSelect label={label ?? labels.target} value={value} groups={groups}
      options={missing ? [{ value, label: labels.missingTarget }] : []}
      placeholder={placeholder ?? labels.target} invalid={missing} disabled={groups.length === 0}
      onChange={(next) => {
        const ref = targets.get(next)
        if (ref) onChange(ref)
      }} />
  )
}

function RouteKindSelect({ value, onChange, hasFollowUp = false, continuationOnly = false }: {
  value: PrimaryRouteKind; onChange: (kind: PrimaryRouteKind) => void; hasFollowUp?: boolean; continuationOnly?: boolean
}) {
  const labels = useInteractiveLabels()
  return <InteractiveSelect label={labels.routeType} value={value} onChange={onChange}
    options={[{ value: 'choice', label: labels.choose, disabled: continuationOnly }, { value: 'continue', label: labels.continue, disabled: hasFollowUp }]} />
}

function AddConnection({ project, onAdd, continuationOnly }: {
  project: InteractiveProject
  onAdd: (target: NodeRef, kind: PrimaryRouteKind) => void
  continuationOnly: boolean
}) {
  const labels = useInteractiveLabels()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<NodeRef | null>(null)
  const [kind, setKind] = useState<PrimaryRouteKind>('choice')
  return <>
    <Button type="button" variant="ghost" size="xs"
      onClick={() => {
        setTarget(null)
        setKind('choice')
        setOpen(true)
      }}><Plus />{labels.addRoute}</Button>
    {open && <InspectorDialog title={labels.addRoute} description={labels.inspectorDialogHint} onClose={() => setOpen(false)}>
      <div className="grid gap-3">
        <PropertyRow label={labels.target}><TargetSelect project={project} target={target} onChange={setTarget} /></PropertyRow>
        <PropertyRow label={labels.routeType}>
          {continuationOnly ? <span className="text-sm">{labels.continue}</span> : <RouteKindSelect value={kind} onChange={setKind} />}
        </PropertyRow>
        <InspectorSaveActions disabled={!target} onClose={() => setOpen(false)} onSave={() => {
          if (!target) return
          setOpen(false)
          onAdd(target, continuationOnly ? 'continue' : kind)
        }} />
      </div>
    </InspectorDialog>}
  </>
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  const headingId = useId()
  return <section aria-labelledby={headingId} className="grid min-w-0 gap-2 border-t pt-3">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
      <h3 id={headingId} className="text-sm font-medium">{title}</h3>{action}
    </div>
    {children}
  </section>
}

function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] items-center gap-2">
      <span className="text-[13px] text-muted-foreground">{label}</span>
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

function ResultTarget({ project, flow, sourceId, result, edgeId, onChange, draftTarget }: {
  project: InteractiveProject
  flow: InteractiveFlow
  sourceId: string
  result: InteractiveResultRef
  edgeId: string | undefined
  onChange: SetResultTarget
  draftTarget?: NodeRef | null | undefined
}) {
  const labels = useInteractiveLabels()
  const edge = flow.edges.find(({ id, kind, from }) =>
    id === edgeId && kind === 'result' && from.flowId === flow.id && from.nodeId === sourceId)
  const fallback = result.kind === 'response' ? labels.inheritedTarget : labels.conditionalTarget
  const label = result.kind === 'draw-incomplete' ? labels.drawIncompleteTarget : labels.resultTarget
  const target = draftTarget === undefined ? edge?.to ?? null : draftTarget
  const missing = draftTarget === undefined && edgeId !== undefined && !edge
  return (
    <div className="grid gap-1 text-xs font-medium">
      {label}
      <TargetSelect project={project} target={target}
        label={label} placeholder={missing ? labels.missingResult : fallback}
        onChange={(target) => onChange(result, target)} />
      {missing && <p role="alert" className="text-destructive">{labels.missingResult}</p>}
      {(target || missing) && <Button type="button" size="xs" variant="ghost" className="justify-self-start"
        onClick={() => onChange(result, undefined)}>{labels.clearResultTarget}</Button>}
    </div>
  )
}

function DefaultRouteSettings({ label, project, outgoing, onChange, draftTarget }: {
  label: string
  project: InteractiveProject
  outgoing: InteractiveEdge[]
  onChange: (target: NodeRef) => void
  draftTarget?: NodeRef | undefined
}) {
  const labels = useInteractiveLabels()
  const defaults = outgoing.filter(isInteractiveFallback)
  const fallback = draftTarget ?? defaults[0]?.to
  if (defaults.length > 1) return <p role="status" className="text-xs text-destructive">{labels.multipleDefaultRoutes}</p>
  return (
    <>
      <PropertyRow label={label}>
        <TargetSelect project={project} target={fallback ?? null}
          label={label} placeholder={labels.pickDefaultRoute} onChange={onChange} />
      </PropertyRow>
      {!fallback && outgoing.length > 0 && <p role="status" className="text-xs text-muted-foreground">{labels.noDefaultRoute}</p>}
    </>
  )
}

function ChoiceTimeField({ window, onChange, closes = false }: {
  window: InteractiveChoiceWindow
  onChange: (window: InteractiveChoiceWindow) => void
  closes?: boolean
}) {
  const labels = useInteractiveLabels()
  const [invalid, setInvalid] = useState(false)
  const milliseconds = closes ? window.closeAtMs : window.openAtMs
  const label = closes ? labels.actionEnd : labels.openAtSeconds
  return <>
    <PropertyRow label={label}>
      <Input key={milliseconds ?? 'unset'} aria-label={label} aria-invalid={invalid || undefined}
        type="number" min={0} step="any" defaultValue={milliseconds === undefined ? '' : String(milliseconds / 1000)} inputMode="decimal"
        onChange={() => setInvalid(false)}
        onBlur={(event) => {
          const input = event.currentTarget
          const clearClose = closes && !input.value && !input.validity.badInput
          const next = clearClose ? undefined : Math.round(input.valueAsNumber * 1000)
          const result = InteractiveChoiceWindowSchema.safeParse({
            ...window, ...(closes ? { closeAtMs: next } : { openAtMs: next }),
          })
          setInvalid(!result.success)
          if (!result.success) return
          input.value = next === undefined ? '' : String(next / 1000)
          if (next !== milliseconds) onChange(result.data)
        }}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
    </PropertyRow>
    {invalid && <p role="alert" className="text-xs text-destructive">{closes ? labels.invalidActionTime : labels.invalidChoiceTime}</p>}
  </>
}

function VideoChoiceSettings({ project, window, outgoing, duringOnly, onWindowChange, onDefaultRoute, defaultTarget }: {
  project: InteractiveProject
  window: InteractiveChoiceWindow | undefined
  outgoing: InteractiveEdge[]
  duringOnly: boolean
  onWindowChange: (window: InteractiveChoiceWindow | undefined) => void
  onDefaultRoute: (target: NodeRef) => void
  defaultTarget?: NodeRef | undefined
}) {
  const labels = useInteractiveLabels()

  return (
    <div className="grid gap-2">
      <PropertyRow label={labels.choiceTiming}>
        <InteractiveSelect label={labels.choiceTiming} value={window ? 'during' : 'end'}
          options={[{ value: 'end', label: labels.atVideoEnd, disabled: duringOnly }, { value: 'during', label: labels.duringVideo }]}
          onChange={(value) => onWindowChange(value === 'during' ? { openAtMs: 1000 } : undefined)} />
      </PropertyRow>
      {window && (
        <>
          <ChoiceTimeField window={window} onChange={onWindowChange} />
          <ChoiceTimeField window={window} onChange={onWindowChange} closes />
          <DefaultRouteSettings label={labels.defaultRoute} project={project} outgoing={outgoing}
            draftTarget={defaultTarget} onChange={onDefaultRoute} />
        </>
      )}
    </div>
  )
}

function VideoActionSettings({ action, variables, readOnlyVariableIds, onChange }: {
  action: InteractiveAction | undefined
  variables: { global: InteractiveProject['variables']; local: InteractiveFlow['variables'] }
  readOnlyVariableIds: ReadonlySet<string>
  onChange: (action: InteractiveAction | undefined) => void
}) {
  const labels = useInteractiveLabels()
  const [invalidTime, setInvalidTime] = useState(false)

  function updateTimes(openAtMs: number, closeAtMs: number | undefined) {
    if (!action) return
    const result = InteractiveActionSchema.safeParse({ ...action, openAtMs, closeAtMs })
    setInvalidTime(!result.success)
    if (result.success) onChange(result.data)
  }

  if (!action) {
    return (
      <PropertyRow label={labels.videoAction}>
        <Button type="button" variant="outline" size="sm" className="justify-self-start"
          onClick={() => onChange({ id: createId('action'), label: labels.defaultActionLabel, openAtMs: 0, effects: [] })}>
          <Plus />{labels.addAction}
        </Button>
      </PropertyRow>
    )
  }

  return (
    <div className="grid min-w-0 gap-2 rounded-lg border border-border/75 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">{labels.videoAction}</span>
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onChange(undefined)}>
          {labels.removeAction}
        </Button>
      </div>
      <TextField label={labels.actionLabel} value={action.label}
        onChange={(label) => label && onChange({ ...action, label })} />
      <PropertyRow label={labels.actionStart}>
        <Input key={action.openAtMs} aria-label={labels.actionStart} aria-invalid={invalidTime || undefined}
          type="number" min={0} step="any" defaultValue={String(action.openAtMs / 1000)} inputMode="decimal"
          onChange={() => setInvalidTime(false)}
          onBlur={(event) => {
            const input = event.currentTarget
            const seconds = input.valueAsNumber
            if (!Number.isFinite(seconds) || seconds < 0) {
              setInvalidTime(true)
              return
            }
            updateTimes(Math.round(seconds * 1000), action.closeAtMs)
          }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      </PropertyRow>
      <PropertyRow label={labels.actionEnd}>
        <Input key={action.closeAtMs ?? 'open'} aria-label={labels.actionEnd} aria-invalid={invalidTime || undefined}
          type="number" min={0} step="any" defaultValue={action.closeAtMs === undefined ? '' : String(action.closeAtMs / 1000)}
          inputMode="decimal" placeholder={labels.none}
          onChange={() => setInvalidTime(false)}
          onBlur={(event) => {
            const input = event.currentTarget
            if (input.value.trim() === '') {
              updateTimes(action.openAtMs, undefined)
              return
            }
            const seconds = input.valueAsNumber
            if (!Number.isFinite(seconds) || seconds <= 0) {
              setInvalidTime(true)
              return
            }
            updateTimes(action.openAtMs, Math.round(seconds * 1000))
          }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      </PropertyRow>
      {invalidTime && <p role="alert" className="text-xs text-destructive">{labels.invalidActionTime}</p>}
      <section aria-label={labels.actionRule} className="grid gap-2">
        <h4 className="text-xs font-medium text-muted-foreground">{labels.actionRule}</h4>
        <InteractiveEdgeRuleEditor variables={variables} rule={action.rule}
          onChange={(rule) => onChange({ ...action, rule })} />
      </section>
      <section aria-label={labels.actionEffects} className="grid gap-2">
        <h4 className="text-xs font-medium text-muted-foreground">{labels.actionEffects}</h4>
        <InteractiveEffectsEditor variables={variables} effects={action.effects} readOnlyVariableIds={readOnlyVariableIds}
          onChange={(effects) => onChange({ ...action, effects })} />
      </section>
    </div>
  )
}

export function InteractiveJumpInspector({ project, flow, node, onUpdate, onOpen }: {
  project: InteractiveProject
  flow: InteractiveFlow
  node: InteractiveJumpNode
  onUpdate: (target: NodeRef) => void
  onOpen: (target: NodeRef) => void
}) {
  const labels = useInteractiveLabels()
  const target = resolveInteractiveSceneRef(project, { flowId: flow.id, nodeId: node.id })
  return (
    <div className="grid gap-3">
      <h2 className="text-sm font-semibold">{labels.jumpNode}</h2>
      <PropertyRow label={labels.target}>
        <div className="flex min-w-0 items-center gap-1">
          <TargetSelect project={project} target={node.jumpTarget} sceneOnly otherThanFlowId={flow.id} onChange={onUpdate} />
          <Button type="button" variant="ghost" size="icon-xs" aria-label={labels.openJumpTarget}
            title={labels.openJumpTarget} disabled={!target} onClick={() => { if (target) onOpen(target) }}>
            <ArrowUpRight aria-hidden />
          </Button>
        </div>
      </PropertyRow>
    </div>
  )
}

function ChoiceResultEditors({ edge, source, variables, readOnlyVariableIds, renderTarget, onChange }: {
  edge: InteractiveEdge
  source: InteractiveGraphNode | undefined
  variables: InteractiveVariableGroups
  readOnlyVariableIds: ReadonlySet<string>
  renderTarget: RenderResultTarget
  onChange: (edge: InteractiveEdge) => void
}) {
  const labels = useInteractiveLabels()
  const canAddFollowUp = source?.media && source.choiceWindow && source.ending === undefined
    && source.interactionTemplate === 'choice-with-follow-up' && source.interactionPlugin
  return (
    <div className="grid gap-2">
      <Disclosure label={labels.acceptEffects}
        summary={describeInteractiveEffects(edge.onAcceptEffects, [...variables.global, ...variables.local], labels) || labels.none}>
        <InteractiveEffectsEditor compact variables={variables} effects={edge.onAcceptEffects ?? []} readOnlyVariableIds={readOnlyVariableIds}
          onChange={(effects) => onChange({ ...edge, onAcceptEffects: effects.length ? effects : undefined })} />
      </Disclosure>
      {(canAddFollowUp || edge.followUp) && <Disclosure label={labels.followUp}
        summary={edge.followUp?.options.map(({ label }) => label).join(' · ') || labels.none}>
        <InteractiveFollowUpEditor edgeId={edge.id} value={edge.followUp} onChange={(followUp) => onChange({ ...edge, followUp })}
          variables={variables} readOnlyVariableIds={readOnlyVariableIds} renderTarget={renderTarget} />
      </Disclosure>}
    </div>
  )
}

function InspectorDialog({ title, description, onClose, children }: {
  title: string
  description: string
  onClose: () => void
  children: ReactNode
}) {
  const labels = useInteractiveLabels()
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-2xl flex-col gap-0 p-0">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="truncate">{description}</DialogDescription>
        </div>
        <DialogClose render={<Button size="icon-sm" variant="ghost" aria-label={labels.done}><X /></Button>} />
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4">{children}</div>
    </DialogContent>
  </Dialog>
}

function InspectorSaveActions({ onClose, onSave, disabled }: {
  onClose: () => void; onSave: () => void; disabled?: boolean | undefined
}) {
  const { t } = useTranslation()
  const labels = useInteractiveLabels()
  return <div className="sticky -bottom-4 z-10 -mx-4 -mb-4 flex justify-end gap-2 border-t bg-popover px-4 pt-3 pb-4">
    <Button variant="outline" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
    <Button size="sm" variant="accent" disabled={disabled ?? false} onClick={onSave}>{labels.saveChanges}</Button>
  </div>
}

function nodeInteractionTemplate(node: InteractiveNode, hasFollowUp: boolean): InteractiveTemplate | undefined {
  if (!node.media || node.ending !== undefined) return undefined
  return node.interactionTemplate ?? node.challenge?.kind ?? (node.choiceWindow
    ? (node.interactionPlugin?.pathBindings ? 'path-choice' : hasFollowUp ? 'choice-with-follow-up' : 'choice')
    : node.action ? 'action' : undefined)
}

function presetPatch(node: InteractiveNode, preset: InteractiveComponentPreset, labels: ReturnType<typeof useInteractiveLabels>): Partial<InteractiveNode> {
  const { template, definition } = preset
  const plugin = definition ? createInteractivePluginDraft(definition, node.interactionPlugin) : undefined
  const patch = { interactionTemplate: template, interactionPlugin: plugin }
  if (template === 'action') return {
    ...patch, choiceWindow: undefined, challenge: undefined,
    action: node.action ?? { id: createId('action'), label: labels.defaultActionLabel, openAtMs: 0, effects: [] },
  }
  if (template === 'draw' || template === 'unlock') return {
    ...patch, choiceWindow: undefined, action: undefined,
    challenge: node.challenge?.kind === template ? node.challenge : template === 'draw' ? {
      kind: 'draw', id: createId('challenge'), label: labels.drawTemplate, openAtMs: 0,
      outcomes: [{ id: createId('outcome'), label: labels.outcome + ' 1', weight: 1 }],
    } : undefined,
  }
  return { ...patch, choiceWindow: node.choiceWindow ?? { openAtMs: 1000 }, action: undefined, challenge: undefined }
}

type ConfigPane = 'rules' | 'renderer' | 'display' | 'placement'
type NodeDialog = { kind: 'picker' } | { kind: 'config'; preset?: InteractiveComponentPreset; pane: ConfigPane } | { kind: 'effects' }

function NodeInteractionEditor({ project, flow, node, outgoing, preset, initialPane, onUpdate, onDefaultRoute, onResultTarget, onClose }: {
  project: InteractiveProject
  flow: InteractiveFlow
  node: InteractiveNode
  outgoing: InteractiveEdge[]
  preset?: InteractiveComponentPreset | undefined
  initialPane: ConfigPane
  onUpdate: NodeProps['onUpdate']
  onDefaultRoute: NodeProps['onDefaultRoute']
  onResultTarget: SetResultTarget
  onClose: () => void
}) {
  const labels = useInteractiveLabels()
  const choices = outgoing.filter(({ kind }) => kind === 'choice')
  const hasFollowUp = choices.some(({ followUp }) => followUp)
  const [patch, setPatch] = useState<Partial<InteractiveNode>>(() => preset ? presetPatch(node, preset, labels) : {})
  const configured = { ...node, ...patch }
  const { challenge, interactionPlugin } = configured
  const { request } = useInteractionComponents()
  const definition = preset?.definition ?? (interactionPlugin && request.status === 'ready'
    ? request.components.find(({ id, version }) => id === interactionPlugin.id && version === interactionPlugin.version)
    : undefined)
  const maxDrawOutcomes = definition?.authoring.maxDrawOutcomes
  const exceedsDrawLimit = challenge?.kind === 'draw' && maxDrawOutcomes !== undefined
    && challenge.outcomes.length > maxDrawOutcomes
  const checkingDrawLimit = challenge?.kind === 'draw' && Boolean(interactionPlugin && !preset?.definition)
    && request.status === 'loading'
  const template = nodeInteractionTemplate(configured, hasFollowUp)
  const needsPassword = template === 'unlock' && !challenge
  const [pane, setPane] = useState(initialPane)
  const [defaultTarget, setDefaultTarget] = useState<NodeRef>()
  const [resultTargets, setResultTargets] = useState<Record<string, { result: InteractiveResultRef; target: NodeRef | null }>>({})
  const [pluginDraft, setPluginDraft] = useState<{ value: InteractivePluginRef | undefined; valid: boolean }>()
  const updatePluginDraft = useCallback((value: InteractivePluginRef | undefined, valid: boolean) => {
    setPluginDraft({ value, valid })
  }, [])
  const variables = { global: project.variables, local: flow.variables }
  const readOnlyVariableIds = getPityVariableIds(project, flow)
  const showDisplay = choices.length > 0 && configured.ending === undefined
  const showRenderer = configured.ending === undefined && configured.interactionPlugin !== undefined
  const showPlacement = configured.ending === undefined
  const currentPane = (pane === 'renderer' && !showRenderer) || (pane === 'display' && !showDisplay)
    || (pane === 'placement' && !showPlacement) ? 'rules' : pane
  const update = (changes: Partial<InteractiveNode>) => setPatch((current) => ({ ...current, ...changes }))
  const stageResultTarget: SetResultTarget = (result, target) =>
    setResultTargets((current) => ({ ...current, [JSON.stringify(result)]: { result, target: target ?? null } }))

  const renderTarget: RenderResultTarget = (result, edgeId) => (
    <ResultTarget project={project} flow={flow} sourceId={node.id} result={result} edgeId={edgeId}
      draftTarget={resultTargets[JSON.stringify(result)]?.target} onChange={stageResultTarget} />
  )

  function save() {
    if (checkingDrawLimit || exceedsDrawLimit) return
    const changes = { ...patch, ...(showRenderer && pluginDraft && { interactionPlugin: pluginDraft.value }) }
    if (Object.keys(changes).length) onUpdate(changes)
    if (defaultTarget) onDefaultRoute(defaultTarget)
    for (const { result, target } of Object.values(resultTargets)) {
      if (result.kind === 'draw' && (challenge?.kind !== 'draw' || !challenge.outcomes.some(({ id }) => id === result.outcomeId))) continue
      if (result.kind === 'draw-incomplete' && (challenge?.kind !== 'draw' || !challenge.allowIncomplete)) continue
      onResultTarget(result, target ?? undefined)
    }
    onClose()
  }

  return <div className="grid gap-4">
    {(showRenderer || showDisplay || showPlacement) && <SegmentedTabs value={currentPane} onChange={setPane}
      listClassName="h-9 flex-wrap" triggerClassName="px-2.5 text-[13px]"
      options={[
        { key: 'rules', label: labels.playbackRules },
        ...(showRenderer ? [{ key: 'renderer' as const, label: labels.componentParameters }] : []),
        ...(showDisplay ? [{ key: 'display' as const, label: labels.displayChoice }] : []),
        ...(showPlacement ? [{ key: 'placement' as const, label: labels.placement }] : []),
      ]} />}
    {exceedsDrawLimit && <p role="alert" className="text-xs text-destructive">
      {labels.drawOutcomeOverLimit.replace('{count}', String(maxDrawOutcomes))}
    </p>}
    <div hidden={currentPane !== 'rules'} className="grid gap-3">
      {node.ending !== undefined &&
        <TextField label={labels.endingName} value={configured.ending ?? ''}
          onChange={(ending) => update({ ending: ending || undefined })} />}
      {configured.ending === undefined && configured.media && (needsPassword ? (
        <InteractivePasswordField onSave={(password) => update({
          interactionTemplate: 'unlock', choiceWindow: undefined, action: undefined,
          challenge: {
            kind: 'unlock', id: createId('challenge'), label: labels.unlockTemplate, openAtMs: 0,
            maxAttempts: 3, successEffects: [], ...password,
          },
        })} />
      ) : challenge ? <>
        <InteractiveChallengeEditor key={challenge.id} value={challenge} variables={variables}
          maxDrawOutcomes={maxDrawOutcomes}
          readOnlyVariableIds={readOnlyVariableIds} onChange={(challenge) => update({ challenge })} renderTarget={renderTarget} />
        <DefaultRouteSettings label={labels.challengeContinuation} project={project} outgoing={outgoing}
          draftTarget={defaultTarget} onChange={setDefaultTarget} />
      </> : <>
        {template === 'choice-with-follow-up' && !hasFollowUp && <p className="text-sm text-muted-foreground">{labels.followUpHint}</p>}
        {template !== 'action' && <VideoChoiceSettings project={project} window={configured.choiceWindow}
          outgoing={outgoing} duringOnly={hasFollowUp || showRenderer || Boolean(preset)} defaultTarget={defaultTarget}
          onWindowChange={(choiceWindow) => update({ choiceWindow, ...(!choiceWindow && { interactionTemplate: undefined }) })}
          onDefaultRoute={setDefaultTarget} />}
        {(template === 'action' || configured.action) && <VideoActionSettings action={configured.action} variables={variables}
          readOnlyVariableIds={readOnlyVariableIds} onChange={(action) =>
            update({ action, ...(!action && template === 'action' && { interactionTemplate: undefined, interactionPlugin: undefined }) })} />}
      </>)}
    </div>
    {showRenderer && <div hidden={currentPane !== 'renderer'}>
      <InteractivePluginSettings choices={choices} template={template} value={configured.interactionPlugin}
        definition={preset?.definition} locked variables={variables} readOnlyVariableIds={readOnlyVariableIds}
        onChange={(value) => updatePluginDraft(value, true)} onDraftChange={updatePluginDraft} />
      {!preset && template === 'choice' && <Button size="sm" type="button" variant="ghost" onClick={() => {
        update({ interactionPlugin: undefined })
        setPane('rules')
      }}>{labels.removePlugin}</Button>}
    </div>}
    {currentPane === 'placement' && <InteractionPlacementEditor value={configured.interactionPlacement}
      aspectRatio={project.aspectRatio} onChange={(interactionPlacement) => update({ interactionPlacement })} />}
    {showDisplay && <div hidden={currentPane !== 'display'} className="grid gap-2">
      <PropertyRow label={labels.displayChoice}>
        <InteractiveSelect label={labels.displayChoice} value={configured.choiceStyle ?? 'list'}
          options={[{ value: 'list', label: labels.list }, { value: 'subtitle', label: labels.subtitle }, { value: 'cards', label: labels.cards }]}
          onChange={(choiceStyle) => update({ choiceStyle })} />
      </PropertyRow>
      <TextField label={labels.prompt} value={configured.prompt ?? ''} onChange={(prompt) => update({ prompt: prompt || undefined })} />
    </div>}
    <InspectorSaveActions onClose={onClose} onSave={save}
      disabled={needsPassword || checkingDrawLimit || exceedsDrawLimit || (showRenderer && pluginDraft?.valid !== true)} />
  </div>
}

function EntryEffectsDialog({ project, flow, node, onSave, onClose }: {
  project: InteractiveProject; flow: InteractiveFlow; node: InteractiveNode
  onSave: (effects: InteractiveEffect[]) => void; onClose: () => void
}) {
  const labels = useInteractiveLabels()
  const [effects, setEffects] = useState(node.effects ?? [])
  return <InspectorDialog title={labels.enterEffects} description={node.name} onClose={onClose}>
    <div className="grid gap-4">
      <InteractiveEffectsEditor variables={{ global: project.variables, local: flow.variables }} effects={effects}
        readOnlyVariableIds={getPityVariableIds(project, flow)} onChange={setEffects} />
      <InspectorSaveActions onClose={onClose} onSave={() => { onSave(effects); onClose() }} />
    </div>
  </InspectorDialog>
}

export function InteractiveNodeInspector({
  project, flow, node, scene, sceneBlocks, previousScene, onUpdate, onAddEdge, onDefaultRoute, onResultTarget, onEdge, onEdgeMenu,
}: NodeProps) {
  const labels = useInteractiveLabels()
  const [dialog, setDialog] = useState<NodeDialog>()
  const closeDialog = () => setDialog(undefined)
  const ref = { flowId: flow.id, nodeId: node.id }
  const outgoing = flow.edges.filter(({ from }) => matchesNodeRef(from, ref))
  const choices = outgoing.filter(({ kind }) => kind === 'choice')
  const resultLabels = interactiveResultRoutes(flow, labels)
  const hasFollowUp = choices.some(({ followUp }) => followUp)
  const template = nodeInteractionTemplate(node, hasFollowUp)
  const available: InteractiveTemplate[] = [
    ...(hasFollowUp ? [] : ['choice', 'path-choice', 'action'] as const),
    'choice-with-follow-up',
    ...(choices.length ? [] : ['unlock', 'draw'] as const),
  ]
  const variables = [...project.variables, ...flow.variables]
  const entryEffects = describeInteractiveEffects(node.effects, variables, labels)
  const rendererEffects = node.media && node.ending === undefined
    ? Object.entries(node.interactionPlugin?.pathBindings ?? {}).flatMap(([path, binding]) => {
      const effects = describeInteractiveEffects(binding.onSelectEffects, variables, labels)
      return effects ? [{ key: path, label: binding.label ?? path, effects }] : []
    }) : []
  const actionEffects = node.media && node.ending === undefined
    ? describeInteractiveEffects(node.action?.effects, variables, labels) : ''
  const configured = template !== undefined || Boolean(node.media && node.interactionPlugin && node.ending === undefined)
  const pathBindings = node.interactionPlugin?.pathBindings
  const highlights = pathBindings
    ? [{ label: labels.resultRoute, value: String(Object.values(pathBindings).filter(({ edgeId }) => edgeId !== undefined).length) }]
    : node.challenge?.kind === 'draw' ? [
      { label: labels.outcome, value: String(node.challenge.outcomes.length) },
      { label: labels.pity, value: node.challenge.pity ? labels.yes : labels.no },
    ] : node.challenge?.kind === 'unlock' ? [
      { label: labels.maxAttempts, value: String(node.challenge.maxAttempts) },
    ] : template === 'action' && node.action ? [
      { label: labels.actionLabel, value: node.action.label },
      { label: labels.actionStart, value: String(node.action.openAtMs / 1000) },
    ] : []
  const openConfig = (pane: ConfigPane = 'rules') => setDialog({ kind: 'config', pane })
  const canChooseComponent = Boolean(node.media && node.ending === undefined)

  return (
    <div className="grid min-w-0 gap-3">
      <header className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1"><EditableTitle label={labels.nodeName} value={node.name} onChange={(name) => onUpdate({ name })} /></div>
        {project.entry && matchesNodeRef(project.entry, ref) && <Badge variant="secondary">{labels.entryTag}</Badge>}
      </header>
      <section aria-label={labels.sceneContent} className="grid min-w-0 border-t pt-3">
        <SceneEditorLink flowId={flow.id} node={node} scene={scene} sceneBlocks={sceneBlocks} previousScene={previousScene} />
      </section>
      <section aria-label={labels.playbackMedia} className="grid min-w-0 border-t pt-3">
        <InteractiveVideoField node={node} onChange={(media) => onUpdate({ media })} />
      </section>
      <Section title={labels.connections} action={node.ending === undefined &&
        <AddConnection project={project} onAdd={onAddEdge} continuationOnly={Boolean(node.media && node.challenge)} />}>
        {outgoing.map((edge) => {
          const target = project.flows.find(({ id }) => id === edge.to.flowId)?.nodes.find(({ id }) => id === edge.to.nodeId)
          const name = describeInteractiveEdge(edge, labels, resultLabels.get(edge.id)?.label)
          return <Button key={edge.id} type="button" variant="ghost" size="sm"
            aria-label={name} aria-description={target?.name ?? labels.missingTarget}
            aria-keyshortcuts="Shift+F10"
            className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-1.5 px-1.5 text-start"
            onContextMenu={(event) => onEdgeMenu(event, edge)}
            onClick={() => onEdge(edge)}>
            <span className="truncate" title={name}>{name}</span>
            <ArrowRight aria-hidden className="text-muted-foreground" />
            <span className="truncate text-end text-muted-foreground" title={target?.name}>{target?.name ?? labels.missingTarget}</span>
          </Button>
        })}
      </Section>
      <Section title={labels.componentSection} action={<div className="flex flex-wrap gap-0.5">
        {canChooseComponent && <Button size="xs" variant="ghost" onClick={() => setDialog({ kind: 'picker' })}>
          {configured ? labels.changeComponent : labels.chooseComponent}
        </Button>}
        {canChooseComponent
          ? <Button size="xs" variant="outline" onClick={() => openConfig()}>{labels.configureInteraction}</Button>
          : node.ending !== undefined
            ? <Button size="xs" variant="ghost" onClick={() => openConfig()}>{labels.editEnding}</Button>
            : choices.length > 0 && <Button size="xs" variant="ghost" onClick={() => openConfig('display')}>
              {labels.displayChoice}
            </Button>}
      </div>}>
        {canChooseComponent ? <>
          <InteractiveComponentPreview template={template ?? 'choice'} value={node.interactionPlugin} highlights={highlights} />
          {node.choiceWindow && <ChoiceTimeField window={node.choiceWindow} onChange={(choiceWindow) => onUpdate({ choiceWindow })} />}
          {!configured && choices.length > 0 && <p className="text-[13px] text-muted-foreground">{labels.atVideoEnd}</p>}
        </> : <p className="text-[13px] text-muted-foreground">
          {node.ending ?? (choices.length ? labels.atVideoEnd : labels.noComponent)}
        </p>}
      </Section>
      <Section title={labels.nodeVariables} action={<Button size="xs" variant="ghost" onClick={() => setDialog({ kind: 'effects' })}>
        {entryEffects ? labels.editEntryEffects : labels.addEntryEffects}
      </Button>}>
        <PropertyRow label={labels.enterEffects}><span className="text-[13px]">{entryEffects || labels.none}</span></PropertyRow>
        {rendererEffects.map(({ key, label, effects }) =>
          <PropertyRow key={key} label={label}>
            <button type="button" className="text-start text-[13px] text-primary hover:underline" onClick={() => openConfig('renderer')}>{effects}</button>
          </PropertyRow>)}
        {actionEffects && <PropertyRow label={node.action?.label ?? labels.videoAction}>
          <button type="button" className="text-start text-[13px] text-primary hover:underline" onClick={() => openConfig()}>{actionEffects}</button>
        </PropertyRow>}
      </Section>
      {dialog?.kind === 'effects' && <EntryEffectsDialog project={project} flow={flow} node={node}
        onSave={(effects) => onUpdate({ effects })} onClose={closeDialog} />}
      {dialog && dialog.kind !== 'effects' && <InspectorDialog
        title={dialog.kind === 'picker' ? labels.chooseComponent : labels.componentSection} description={node.name} onClose={closeDialog}>
        {dialog.kind === 'picker' ? <InteractiveComponentPicker allowedTemplates={available}
          onSelect={(preset) => setDialog({
            kind: 'config', preset, pane: preset.template !== 'draw' && preset.definition ? 'renderer' : 'rules',
          })} />
          : <NodeInteractionEditor project={project} flow={flow} node={node} outgoing={outgoing} preset={dialog.preset}
            initialPane={dialog.pane} onUpdate={onUpdate} onDefaultRoute={onDefaultRoute} onResultTarget={onResultTarget} onClose={closeDialog} />}
      </InspectorDialog>}
    </div>
  )
}

type EdgeEditorProps = {
  project: InteractiveProject; flow: InteractiveFlow; edge: InteractiveEdge
  onUpdate: (edge: InteractiveEdge) => void
  onReorder: (edgeIds: string[]) => void
  onTarget: (target: NodeRef) => void
  onResultTarget: SetResultTarget
}

export function InteractiveEdgeEditorDialog({ onClose, onResultTarget, onUpdate, onReorder, ...props }: EdgeEditorProps & {
  onClose: () => void
}) {
  const labels = useInteractiveLabels()
  const [edge, setEdge] = useState(props.edge)
  const [order, setOrder] = useState<string[]>()
  const [targets, setTargets] = useState<Record<string, { result: InteractiveResultRef; target: NodeRef | null }>>({})
  const remaining = order?.map((id) => props.flow.edges.find((item) => item.id === id)).filter((item): item is InteractiveEdge => Boolean(item))
  const flow = remaining ? {
    ...props.flow, edges: [...props.flow.edges.filter(({ id }) => !order?.includes(id)), ...remaining],
  } : props.flow
  return <InspectorDialog title={labels.routeSettings} description={props.edge.label} onClose={onClose}>
    <div className="grid gap-4">
      <InteractiveEdgeInspector {...props} flow={flow} edge={edge} onUpdate={setEdge} onReorder={setOrder}
        draftTarget={(result) => targets[JSON.stringify(result)]?.target}
        onResultTarget={(result, target) =>
          setTargets((current) => ({ ...current, [JSON.stringify(result)]: { result, target: target ?? null } }))} />
      <InspectorSaveActions onClose={onClose} onSave={() => {
        if (edge !== props.edge) onUpdate(edge)
        if (order) onReorder(order)
        for (const { result, target } of Object.values(targets)) {
          if (result.kind === 'response' && result.edgeId === edge.id &&
            !edge.followUp?.options.some(({ id }) => id === result.optionId)) continue
          onResultTarget(result, target ?? undefined)
        }
        onClose()
      }} />
    </div>
  </InspectorDialog>
}

function InteractiveEdgeInspector({ project, flow, edge, onUpdate, onReorder, onTarget, onResultTarget, draftTarget }: EdgeEditorProps & {
  draftTarget: (result: InteractiveResultRef) => NodeRef | null | undefined
}) {
  const labels = useInteractiveLabels()
  const variables = { global: project.variables, local: flow.variables }
  const readOnlyVariableIds = getPityVariableIds(project, flow)
  const sourceEdges = flow.edges.filter(({ from }) => matchesNodeRef(from, edge.from))
    .map((stored) => stored.id === edge.id ? edge : stored)
  const ordered = sourceEdges.filter(({ kind }) => kind !== 'result')
  const continuations = ordered.filter(({ kind }) => kind === 'continue')
  const fallbackIndex = continuations.findIndex(isInteractiveFallback)
  const fallbackOutOfOrder = fallbackIndex >= 0 && fallbackIndex !== continuations.length - 1
  const index = ordered.findIndex(({ id }) => id === edge.id)
  const source = flow.nodes.find(({ id }) => id === edge.from.nodeId)
  const route = edge.kind === 'result' ? interactiveResultRoutes(flow, labels).get(edge.id) : undefined
  const boundResult = route?.sourceId === edge.from.nodeId ? route : undefined
  const target = (boundResult && draftTarget(boundResult.result)) ?? edge.to
  const hasTarget = Boolean(resolveInteractiveSceneRef(project, target))
  const renderTarget: RenderResultTarget = (result, edgeId) => (
    <ResultTarget project={project} flow={flow} sourceId={edge.from.nodeId} result={result} edgeId={edgeId}
      onChange={onResultTarget} draftTarget={draftTarget(result)} />
  )
  const summary = describeInteractiveRule(edge.rule, [...project.variables, ...flow.variables], labels)
  function move(offset: number) {
    const ids = ordered.map(({ id }) => id)
    const other = ids[index + offset]
    if (!other) return
    ids[index] = other
    ids[index + offset] = edge.id
    let next = 0
    onReorder(sourceEdges.map(({ id, kind }) => kind === 'result' ? id : ids[next++]!))
  }
  return (
    <div className="grid min-w-0 gap-4">
      <header className="-mx-2">
        {edge.kind === 'result'
          ? <h2 className="px-2 text-base font-semibold">{describeInteractiveEdge(edge, labels, boundResult?.label)}</h2>
          : <EditableTitle label={labels.routeName} value={edge.label} onChange={(label) => onUpdate({ ...edge, label })} />}
      </header>
      <div className="grid gap-2">
        {edge.kind !== 'result' && <PropertyRow label={labels.routeType}>
          <RouteKindSelect value={edge.kind} hasFollowUp={Boolean(edge.followUp || edge.onAcceptEffects?.length)}
            continuationOnly={Boolean(source?.challenge)} onChange={(kind) => onUpdate({ ...edge, kind })} />
        </PropertyRow>}
        <PropertyRow label={labels.target}>
          <div className="flex min-w-0 items-center gap-1">
            {edge.kind === 'result' && !boundResult
              ? <span role="alert" className="text-xs text-destructive">{labels.missingResult}</span>
              : <TargetSelect project={project} target={target} onChange={(to) => {
                if (boundResult) onResultTarget(boundResult.result, to)
                else onUpdate({ ...edge, to })
              }} />}
            <Button type="button" variant="ghost" size="icon-xs" aria-label={labels.locateTarget} title={labels.locateTarget}
              disabled={!hasTarget} onClick={() => onTarget(target)}><ArrowUpRight aria-hidden /></Button>
          </div>
        </PropertyRow>
      </div>
      {edge.kind !== 'result' && ordered.length > 1 && (
        <PropertyRow label={edge.kind === 'choice' ? labels.choiceOrder : labels.priority}>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums text-muted-foreground">{index + 1} / {ordered.length}</span>
            <Button type="button" variant="outline" size="xs" disabled={index <= 0} onClick={() => move(-1)}>{labels.earlier}</Button>
            <Button type="button" variant="outline" size="xs" disabled={index >= ordered.length - 1} onClick={() => move(1)}>{labels.later}</Button>
          </div>
        </PropertyRow>
      )}
      {edge.kind !== 'result' && fallbackOutOfOrder && <p role="status" className="text-xs text-destructive">{labels.fallbackOrder}</p>}
      {edge.kind !== 'result' && <Disclosure label={labels.rule} summary={summary || (isInteractiveFallback(edge) ? labels.fallback : labels.none)}>
        <InteractiveEdgeRuleEditor compact variables={variables} rule={edge.rule} onChange={(rule) => onUpdate({ ...edge, rule })} />
      </Disclosure>}
      <Disclosure label={labels.effects} summary={describeInteractiveEffects(edge.effects, [...variables.global, ...variables.local], labels) || labels.none}>
        <InteractiveEffectsEditor compact variables={variables} effects={edge.effects ?? []} readOnlyVariableIds={readOnlyVariableIds}
          onChange={(effects) => onUpdate({ ...edge, effects })} />
      </Disclosure>
      {edge.kind === 'choice' && <ChoiceResultEditors edge={edge} source={source} variables={variables}
        readOnlyVariableIds={readOnlyVariableIds} renderTarget={renderTarget} onChange={onUpdate} />}
    </div>
  )
}
