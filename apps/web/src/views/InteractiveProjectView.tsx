import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { ArrowClockwise, ArrowCounterClockwise, ArrowUpRight, BezierCurve, BracketsCurly, FilmSlate, Flag, LineSegments, Play, Plus, Stop, Swatches, Trash } from '@phosphor-icons/react'
import { createId, INTERACTIVE_SCRIPT_ID, isInteractiveFallback, isInteractiveSceneNode, matchesNodeRef, nextInteractiveNodePosition, resolveInteractiveSceneRef } from '@dreamloom/script-core'
import type { InteractiveEdge, InteractiveNodePatch, InteractiveProject, InteractiveResultRef, NodeRef } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import type { FilmPlayerView, FilmPlayerViewState } from '@dreamloom/wrangler-player'
import type { NodeSelectionChange } from '@xyflow/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useTranslation } from '../i18n/index.js'
import { InteractiveFlowCanvas } from '../interactive/InteractiveFlowCanvas.js'
import { InteractionManifestExport } from '../interactive/InteractionManifestExport.js'
import { InteractiveEdgeEditorDialog, InteractiveJumpInspector, InteractiveNodeInspector, TargetSelect } from '../interactive/InteractiveInspector.js'
import { InteractivePlayPanel, InteractivePlayStage } from '../interactive/InteractivePlayPanel.js'
import { InteractiveVariablePanel } from '../interactive/InteractiveRules.js'
import { InteractiveSidebar } from '../interactive/InteractiveSidebar.js'
import { captureFilmPlayback, findFilmNode, toFilmManifest, type FilmPlaybackDraft } from '../interactive/film-playback.js'
import { interactiveResultRoutes, sceneBlocksById } from '../interactive/interactive-graph.js'
import type { InteractiveEdgeStyle } from '../interactive/interactive-edge-route.js'
import { useInteractiveLabels } from '../interactive/interactive-labels.js'
import { sceneVideoAssetId } from '../interactive/interactive-video-source.js'
import { CanvasContextMenu, type CanvasMenuEntry } from '../production/CanvasContextMenu.js'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'

type Selection = { type: 'nodes'; ids: string[] } | { type: 'edge'; id: string; editing?: true } | { type: 'variables' }
type Playback = FilmPlaybackDraft & { startAt: NodeRef }
type NodeMenu = { ref: NodeRef; x: number; y: number }
type PaneMenu = { x: number; y: number }
type EdgeMenu = PaneMenu & { flowId: string; edgeId: string }
type TargetDialogKind = 'jump' | 'entry' | 'trial'

const isMacPlatform = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"]') !== null

const nodeColors = [
  ['red', '#e11d48'],
  ['brown', '#8b4513'],
  ['green', '#62bc6b'],
  ['violet', '#7c3aed'],
  ['yellow', '#f5c518'],
  ['blue', '#0ea5e9'],
  ['gray', '#71717a'],
  ['orange', '#f97316'],
  ['white', '#ffffff'],
  ['black', '#18181b'],
] as const

function openCanvasMenuFromKeyboard(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return
  const target = event.target
  if (!(target instanceof HTMLElement) || target.getAttribute('aria-keyshortcuts') !== 'Shift+F10') return
  event.preventDefault()
  const { left, bottom } = target.getBoundingClientRect()
  target.dispatchEvent(new window.MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2, clientX: left, clientY: bottom,
  }))
}

function AddFlow({ onAdd }: { onAdd: (name: string) => void }) {
  const [open, setOpen] = useState(false)
  const labels = useInteractiveLabels()
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={labels.addFlow} title={labels.addFlow} />}>
        <Plus />
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{labels.addFlow}</DialogTitle>
        <form className="grid gap-4" onSubmit={(event) => {
          event.preventDefault()
          const name = String(new FormData(event.currentTarget).get('name') ?? '').trim()
          if (!name) return
          onAdd(name)
          setOpen(false)
        }}>
          <label className="grid gap-1 text-sm">{labels.flowName}<Input required name="name" /></label>
          <div className="flex justify-end gap-2">
            <DialogClose size="sm">{t('common.cancel')}</DialogClose>
            <Button size="sm" type="submit" variant="accent">{labels.addFlow}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function NodeTargetDialog({ kind, project, flowId, onClose, onConfirm }: {
  kind: TargetDialogKind
  project: InteractiveProject
  flowId: string
  onClose: () => void
  onConfirm: (target: NodeRef) => boolean
}) {
  const labels = useInteractiveLabels()
  const { t } = useTranslation()
  const [target, setTarget] = useState<NodeRef | null>(kind === 'entry' ? project.entry ?? null : null)
  const isJump = kind === 'jump'
  const isEntry = kind === 'entry'
  const title = isJump ? labels.addJumpNode : isEntry ? labels.projectEntry : labels.pickTrialNode
  const hasTargets = project.flows.some((flow) => (!isJump || flow.id !== flowId) && flow.nodes.some(isInteractiveSceneNode))
  const validTarget = target && resolveInteractiveSceneRef(project, target)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        {isEntry && <DialogDescription>{labels.projectEntryHint}</DialogDescription>}
        <form className="grid gap-4" onSubmit={(event) => {
          event.preventDefault()
          if (validTarget && onConfirm(validTarget)) onClose()
        }}>
          {hasTargets ? (
            <TargetSelect project={project} target={target} sceneOnly otherThanFlowId={isJump ? flowId : undefined}
              label={isEntry ? labels.projectEntry : labels.target} onChange={setTarget} />
          ) : (
            <p className="text-sm text-muted-foreground">{isJump ? labels.noJumpTargets : labels.noTrialNodes}</p>
          )}
          <div className="flex justify-end gap-2">
            <DialogClose size="sm">{t('common.cancel')}</DialogClose>
            <Button type="submit" size="sm" variant={isJump ? 'accent' : 'default'} disabled={!validTarget}>
              {isJump ? labels.addJumpNode : isEntry ? t('common.save') : labels.startTrial}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Toolbar({ tab, running, onAdd, onJump, onVariables, onPlay, readManifest }: {
  tab?: 'variables' | undefined
  running: boolean
  onAdd: () => void
  onJump: () => void
  onVariables: () => void
  onPlay: () => void
  readManifest: () => FilmPlaybackDraft['manifest']
}) {
  const labels = useInteractiveLabels()
  return (
    <div role="toolbar" aria-label={labels.flow}
      className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/60 bg-background/75 p-1 shadow-[0_18px_55px_-24px_rgba(0,0,0,0.9)] backdrop-blur-2xl">
      <Button type="button" variant="accent" size="sm" disabled={running} className="h-8 rounded-full" onClick={onAdd}>
        <Plus />{labels.addNode}
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" disabled={running} className="rounded-full"
        aria-label={labels.addJumpNode} title={labels.addJumpNode} onClick={onJump}>
        <ArrowUpRight />
      </Button>
      <span role="separator" aria-orientation="vertical" className="mx-0.5 h-5 w-px bg-border" />
      <Button type="button" variant="ghost" size="sm" disabled={running} aria-pressed={tab === 'variables'}
        className="h-8 rounded-full aria-pressed:bg-muted" onClick={onVariables}>
        <BracketsCurly />{labels.variables}
      </Button>
      <InteractionManifestExport disabled={running} readManifest={readManifest} />
      <Button type="button" size="sm" className="h-8 rounded-full" onClick={onPlay}>
        {running ? <Stop weight="fill" /> : <Play weight="fill" />}{running ? labels.locked : labels.play}
      </Button>
    </div>
  )
}

export function InteractiveProjectView() {
  const { dramaId, session, entityStore } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const labels = useInteractiveLabels()
  const { t } = useTranslation()
  const routeRef = route.name === 'script' ? route.nodeRef : undefined
  const routeFlowId = route.name === 'script' ? routeRef?.flowId ?? route.flowId : undefined
  const routeTrial = route.name === 'script' && route.trial === true
  const [flowId, setFlowId] = useState(routeFlowId)
  const [selection, setSelection] = useState<Selection | undefined>(() =>
    routeRef ? { type: 'nodes', ids: [routeRef.nodeId] } : undefined)
  const [nodeMenu, setNodeMenu] = useState<NodeMenu | null>(null)
  const [paneMenu, setPaneMenu] = useState<PaneMenu | null>(null)
  const [edgeMenu, setEdgeMenu] = useState<EdgeMenu | null>(null)
  const [pendingDelete, setPendingDelete] = useState<NodeRef | null>(null)
  const [pendingDeleteFlowId, setPendingDeleteFlowId] = useState<string>()
  const [targetDialog, setTargetDialog] = useState<TargetDialogKind | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const [edgeStyle, setEdgeStyle] = useState<InteractiveEdgeStyle>('curve')
  const [playback, setPlayback] = useState<Playback | null>(null)
  const [playSnapshot, setPlaySnapshot] = useState<FilmPlayerViewState>()
  const playerRef = useRef<FilmPlayerView | null>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((value) => value + 1)), [session])
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      const workspace = workspaceRef.current
      const target = event.target
      if (!workspace || !(target instanceof Node) || (target !== document.body && !workspace.contains(target))) return
      handleHistoryShortcut(event)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
  const project = useMemo(() => session.getInteractiveProject(), [session, version])
  const blocks = useMemo(() => sceneBlocksById(session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)), [session, version])
  const projection = useScriptProjection(session, entityStore, INTERACTIVE_SCRIPT_ID)
  const routeNodeId = routeRef?.nodeId
  useEffect(() => {
    setFlowId(routeFlowId)
    setSelection((current) => routeNodeId
      ? { type: 'nodes', ids: [routeNodeId] }
      : current?.type === 'nodes' ? undefined : current)
  }, [routeFlowId, routeNodeId])

  useEffect(() => {
    if (!project) return
    if (playback) {
      if (!project.flows.length) {
        setPlayback(null)
        setPlaySnapshot(undefined)
      }
      return
    }
    if (!routeFlowId || routeTrial) return
    const routedFlow = project.flows.find(({ id }) => id === routeFlowId)
    if (routedFlow && (!routeNodeId || routedFlow.nodes.some(({ id }) => id === routeNodeId))) return
    const fallbackId = routedFlow?.id ?? project.flows[0]?.id
    setFlowId(fallbackId)
    setSelection(undefined)
    navigate({ name: 'script', dramaId, ...(fallbackId && { flowId: fallbackId }) }, { replace: true })
  }, [dramaId, navigate, playback, project, routeFlowId, routeNodeId, routeTrial])

  const startPlay = useCallback((ref: NodeRef) => {
    const currentProject = session.getInteractiveProject()
    const startAt = currentProject && resolveInteractiveSceneRef(currentProject, ref)
    if (!currentProject || !startAt) return false
    const currentBlocks = sceneBlocksById(session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID))
    const preview = captureFilmPlayback(currentProject, currentBlocks, (sceneId) =>
      sceneVideoAssetId(session.getProductionRollsByScene(sceneId)))
    setPlaySnapshot(undefined)
    setPlayback({ ...preview, startAt })
    return true
  }, [session])

  useEffect(() => {
    if (!routeTrial || !routeFlowId || !routeNodeId) return
    const nodeRef = { flowId: routeFlowId, nodeId: routeNodeId }
    if (!startPlay(nodeRef)) toast.error(labels.missingTarget)
    navigate({ name: 'script', dramaId, nodeRef }, { replace: true })
  }, [dramaId, labels.missingTarget, navigate, routeFlowId, routeNodeId, routeTrial, startPlay])

  if (!project) return null
  const view = playSnapshot?.film
  const flow = project.flows.find(({ id }) => id === (view?.current?.flowId ?? flowId)) ?? project.flows[0]
  const selectedNodeIds = selection?.type === 'nodes' ? selection.ids : []
  const selectedNode = selectedNodeIds.length === 1 ? flow?.nodes.find(({ id }) => id === selectedNodeIds[0]) : undefined
  const sidebar = (
    <InteractiveSidebar project={project} flow={flow} currentNodeId={view?.current?.nodeId ?? selectedNode?.id}
      locked={Boolean(playback)} onFlow={selectFlow} onDeleteFlow={setPendingDeleteFlowId}
      onNode={(ref) => selectNode(ref, true)} onNodeMenu={openNodeMenu}
      mode="script" onMode={(mode) => {
        if (mode === 'script') return
        if (mode === 'outline') {
          navigate({ name: 'outline', dramaId, ...(flow && { flowId: flow.id }) })
          return
        }
        const node = selectedNode?.media?.kind === 'video'
          ? selectedNode
          : flow?.nodes.find(({ media }) => media?.kind === 'video')
        navigate({ name: 'storyboard', dramaId, ...(flow && (node
          ? { nodeRef: { flowId: flow.id, nodeId: node.id } }
          : { flowId: flow.id })) })
      }}
      addFlow={!playback && <AddFlow onAdd={(name) => {
        const added = flowEdit(() => session.addInteractiveFlow(name))
        if (added) selectFlow(added.id)
      }} />} />
  )

  if (!flow) {
    return (
      <div ref={workspaceRef} data-testid="interactive-project-view" data-inspector="closed"
        className="grid h-full min-h-0 min-w-0 grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)] max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
        {sidebar}
        <div className="grid place-items-center p-4 text-sm text-muted-foreground">
          <div className="grid justify-items-center gap-3">
            <p role="status">{labels.noFlows}</p>
            <div className="flex gap-2">
              {session.interactiveHistory.canUndo() && (
                <Button variant="outline" size="sm" onClick={() => applyHistory('undo')}><ArrowCounterClockwise />{labels.undo}</Button>
              )}
              {session.interactiveHistory.canRedo() && (
                <Button variant="outline" size="sm" onClick={() => applyHistory('redo')}><ArrowClockwise />{labels.redo}</Button>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  const menuNode = !playback && nodeMenu?.ref.flowId === flow.id
    ? flow.nodes.find(({ id }) => id === nodeMenu.ref.nodeId)
    : undefined
  const menuTarget = menuNode ? nodeMenu : null
  const menuEdge = !playback && edgeMenu?.flowId === flow.id
    ? flow.edges.find(({ id }) => id === edgeMenu.edgeId)
    : undefined
  const selectedMenuScene = menuTarget && resolveInteractiveSceneRef(project, menuTarget.ref)
  const borderColor = menuNode?.borderColor?.toLowerCase() ?? ''
  const colorOptions = menuTarget ? [
    ...nodeColors.map(([name, value]) => ({ value, label: labels[name] })),
    ...(borderColor && !nodeColors.some(([, value]) => value === borderColor)
      ? [{ value: borderColor, label: `${labels.currentColor} ${borderColor.toUpperCase()}` }]
      : []),
    { value: '', label: labels.defaultColor },
  ] : []
  const jumpTargetOptions = project.flows.flatMap((targetFlow) =>
    targetFlow.id === flow.id
      ? []
      : targetFlow.nodes.filter(isInteractiveSceneNode).map((node) => ({
          key: `${targetFlow.id}-${node.id}`,
          label: `${targetFlow.name} · ${node.name}`,
          ref: { flowId: targetFlow.id, nodeId: node.id },
        })))
  const menuNodeIsEntry = Boolean(menuTarget && project.entry &&
    matchesNodeRef(project.entry, menuTarget.ref))
  const StyleIcon = edgeStyle === 'curve' ? BezierCurve : LineSegments
  const pendingDeleteNode = pendingDelete
    ? project.flows.find(({ id }) => id === pendingDelete.flowId)?.nodes.find(({ id }) => id === pendingDelete.nodeId)
    : undefined
  const pendingDeleteEdges = pendingDelete && pendingDeleteNode
    ? project.flows.flatMap(({ edges }) => edges).filter(({ from, to }) =>
      matchesNodeRef(from, pendingDelete) || matchesNodeRef(to, pendingDelete)).length
    : 0
  const pendingDeleteFlow = project.flows.find(({ id }) => id === pendingDeleteFlowId)
  const selectedEdge = selection?.type === 'edge' ? flow.edges.find(({ id }) => id === selection.id) : undefined
  const editedEdge = selection?.type === 'edge' && selection.editing ? selectedEdge : undefined
  const inspectorNode = selectedNode ?? (selectedEdge && flow.nodes.find(({ id }) => id === selectedEdge.from.nodeId))
  const showInspector = Boolean(playback || inspectorNode || selection?.type === 'variables')
  const inspectorLabel = selection?.type === 'variables' ? labels.variables : labels.nodeSettings
  const selectedSceneIndex = projection.scenes.findIndex(({ sceneId }) => sceneId === inspectorNode?.sceneId)
  const scene = projection.scenes[selectedSceneIndex]
  const previousScene = selectedSceneIndex > 0 ? projection.scenes[selectedSceneIndex - 1]! : null
  const currentFilmNode = playback && findFilmNode(playback.manifest, view?.current)
  const visitedNodes = new Set(view?.trail.filter(({ ref }) => ref.flowId === flow.id).map(({ ref }) => ref.nodeId))
  const visitedEdges = new Set(view?.trail.flatMap(({ edgeId }) => edgeId ? [edgeId] : []))

  function perform<Value>(action: () => Value): Value | undefined {
    try {
      return action()
    } catch (error) {
      toast.error(labels.operationError, { description: error instanceof Error ? error.message : undefined })
      return undefined
    }
  }

  function flowEdit<Value>(action: () => Value): Value | undefined {
    return perform(() => session.recordInteractiveEdit(action))
  }

  function selectNode(ref: NodeRef, focus = false) {
    if (playback) return
    const destination = project?.flows.find(({ id }) => id === ref.flowId)
    if (!destination?.nodes.some(({ id }) => id === ref.nodeId)) return
    setFlowId(ref.flowId)
    setSelection({ type: 'nodes', ids: [ref.nodeId] })
    if (focus) setFocusRequest((value) => value + 1)
    navigate({ name: 'script', dramaId, nodeRef: ref })
  }

  function selectFlow(id: string | undefined, replace = false) {
    if (playback) return
    setFlowId(id)
    setSelection(undefined)
    navigate({ name: 'script', dramaId, ...(id && { flowId: id }) }, { replace })
  }

  function applyHistory(action: 'undo' | 'redo') {
    if (playback || !perform(() => session.interactiveHistory[action]())) return
    setNodeMenu(null)
    setPaneMenu(null)
    setEdgeMenu(null)
    const current = session.getInteractiveProject()
    const currentFlow = current?.flows.find(({ id }) => id === flow?.id)
    if (!currentFlow) {
      selectFlow(current?.flows[0]?.id, true)
      return
    }
    setSelection((previous) => {
      if (previous?.type === 'nodes') {
        const ids = previous.ids.filter((id) => currentFlow.nodes.some((node) => node.id === id))
        return ids.length ? { type: 'nodes', ids } : undefined
      }
      if (previous?.type === 'edge' && !currentFlow.edges.some(({ id }) => id === previous.id)) return undefined
      return previous
    })
    if (routeRef && !currentFlow.nodes.some(({ id }) => id === routeRef.nodeId)) {
      navigate({ name: 'script', dramaId, flowId: currentFlow.id }, { replace: true })
    }
  }

  function handleHistoryShortcut(event: globalThis.KeyboardEvent) {
    if (playback || event.defaultPrevented || event.isComposing || event.altKey) return
    if (!(event.metaKey || event.ctrlKey) || isEditableTarget(event.target)) return
    const key = event.key.toLowerCase()
    if (key !== 'z' && (key !== 'y' || event.shiftKey)) return
    event.preventDefault()
    applyHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo')
  }

  const clearCanvasSelection = () => {
    if (playback) return
    setSelection(undefined)
    if (routeRef) navigate({ name: 'script', dramaId, flowId: flow.id })
  }

  function changeNodeSelection(changes: NodeSelectionChange[]) {
    setSelection((previous) => {
      const selectedIds = new Set(previous?.type === 'nodes' ? previous.ids : [])
      for (const { id, selected } of changes) {
        if (selected) selectedIds.add(id)
        else selectedIds.delete(id)
      }
      if (selectedIds.size) return { type: 'nodes', ids: [...selectedIds] }
      return previous?.type === 'nodes' ? undefined : previous
    })
  }

  function openNodeMenu(event: MouseEvent, ref: NodeRef) {
    if (playback) return
    event.preventDefault()
    event.stopPropagation()
    setPaneMenu(null)
    setEdgeMenu(null)
    setNodeMenu({ ref, x: event.clientX, y: event.clientY })
  }

  function openEdgeMenu(event: MouseEvent, edge: InteractiveEdge) {
    if (playback) return
    event.preventDefault()
    event.stopPropagation()
    setNodeMenu(null)
    setPaneMenu(null)
    setEdgeMenu({ flowId: edge.from.flowId, edgeId: edge.id, x: event.clientX, y: event.clientY })
  }

  function openPaneMenu(event: MouseEvent | globalThis.MouseEvent) {
    if (playback) return
    event.preventDefault()
    event.stopPropagation()
    setNodeMenu(null)
    setEdgeMenu(null)
    setPaneMenu({ x: event.clientX, y: event.clientY })
  }

  function selectEdge(edge: InteractiveEdge, editing?: true) {
    if (playback) return
    if (routeFlowId !== edge.from.flowId) navigate({ name: 'script', dramaId, flowId: edge.from.flowId })
    setFlowId(edge.from.flowId)
    setSelection({ type: 'edge', id: edge.id, ...(editing && { editing }) })
  }

  function addNode(jumpTarget?: NodeRef) {
    if (!flow || playback) return
    const position = nextInteractiveNodePosition(flow.nodes, selectedNode)
    const added = flowEdit(() => jumpTarget
      ? session.addInteractiveJumpNode(flow.id, { ...position, jumpTarget })
      : session.addInteractiveNode(flow.id, { ...position, name: labels.newScene }))
    if (!added) return false
    const ref = { flowId: flow.id, nodeId: added.id }
    setFlowId(ref.flowId)
    setSelection({ type: 'nodes', ids: [ref.nodeId] })
    setFocusRequest((value) => value + 1)
    navigate({ name: 'script', dramaId, nodeRef: ref })
    return true
  }

  function setProjectEntry(ref: NodeRef): boolean {
    if (playback) return false
    return flowEdit(() => {
      session.setInteractiveEntry(ref)
      return true
    }) === true
  }

  function addEdge(from: NodeRef, to: NodeRef, kind: Exclude<InteractiveEdge['kind'], 'result'>, inspect = true) {
    if (playback) return
    const edges = session.getInteractiveProject()?.flows.find(({ id }) => id === from.flowId)?.edges ?? []
    const order = Math.max(-1, ...edges.filter((edge) => edge.from.nodeId === from.nodeId).map((edge) => edge.order)) + 1
    const edge: InteractiveEdge = { id: createId('edge'), from, to, kind, order, label: labels[kind === 'choice' ? 'choose' : 'continue'] }
    flowEdit(() => {
      session.upsertInteractiveEdge(edge)
      if (inspect) selectEdge(edge)
    })
  }

  function setDefaultRoute(from: NodeRef, to: NodeRef) {
    const edges = session.getInteractiveProject()?.flows.find(({ id }) => id === from.flowId)?.edges ?? []
    const defaults = edges.filter((edge) => matchesNodeRef(edge.from, from) && isInteractiveFallback(edge))
    const fallback = defaults[0]
    if (!fallback) addEdge(from, to, 'continue', false)
    else if (defaults.length === 1 && !matchesNodeRef(fallback.to, to)) {
      flowEdit(() => session.upsertInteractiveEdge({ ...fallback, to }))
    }
  }

  const updateNode = (nodeId: string, patch: InteractiveNodePatch) =>
    flowEdit(() => session.updateInteractiveNode({ flowId: flow.id, nodeId }, patch))
  const updateEdge = (edge: InteractiveEdge) => flowEdit(() => session.upsertInteractiveEdge(edge))
  const deleteEdge = (edge: InteractiveEdge) => flowEdit(() => {
    const route = edge.kind === 'result' ? interactiveResultRoutes(flow, labels).get(edge.id) : undefined
    if (route?.sourceId === edge.from.nodeId) session.setInteractiveResultTarget(edge.from, route.result, undefined)
    else session.removeInteractiveEdge(flow.id, edge.id)
    selectNode(edge.from)
  })
  const setResultTarget = (source: NodeRef, result: InteractiveResultRef, to: NodeRef | undefined) =>
    flowEdit(() => session.setInteractiveResultTarget(source, result, to))

  return (
    <div ref={workspaceRef} data-testid="interactive-project-view" onKeyDown={openCanvasMenuFromKeyboard}
      data-inspector={showInspector ? 'open' : 'closed'}
      className={cn(
        'grid h-full min-h-0 min-w-0 [--interactive-inspector-width:20rem] max-xl:[--interactive-inspector-width:18rem] max-lg:[--interactive-inspector-width:17rem] max-md:block max-md:overflow-y-auto',
        showInspector
          ? 'grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)_var(--interactive-inspector-width)]'
          : 'grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)]',
      )}>
      {sidebar}
      <section aria-label={labels.flowCanvas} className="@container relative min-h-0 min-w-0 max-md:h-[30rem]"
        onContextMenuCapture={(event) => event.preventDefault()}>
        <InteractiveFlowCanvas key={flow.id} flow={flow} project={project}
          selectedNodeIds={playback ? [] : selectedNodeIds}
          edgeStyle={edgeStyle}
          selectedEdgeId={playback ? undefined : selectedEdge?.id}
          visitedNodes={visitedNodes} visitedEdges={visitedEdges} currentNodeId={view?.current?.nodeId}
          focusRequest={focusRequest} locked={Boolean(playback)} onNode={selectNode} onEdge={selectEdge}
          onOpenJump={(ref) => {
            const target = resolveInteractiveSceneRef(project, ref)
            if (target) selectNode(target, true)
          }}
          onNodeSelectionChange={changeNodeSelection} onClearSelection={clearCanvasSelection}
          onNodeMenu={openNodeMenu}
          onEdgeMenu={openEdgeMenu}
          onPaneMenu={openPaneMenu}
          onConnect={(source, target) => {
            const sourceNode = flow.nodes.find(({ id }) => id === source)
            addEdge({ flowId: flow.id, nodeId: source }, { flowId: flow.id, nodeId: target },
              sourceNode?.media && sourceNode.challenge ? 'continue' : 'choice')
          }}
          onMoveNodes={(moves) => flowEdit(() => session.moveInteractiveNodes(flow.id, moves))}
          onAdd={() => addNode()} />
        {!playback && (
          <label className="absolute right-3 top-3 z-10 flex items-center gap-2 rounded-md border bg-background px-2 py-1 text-sm">
            {labels.aspectRatio}
            <select value={project.aspectRatio ?? '16:9'} className="bg-background"
              onChange={({ currentTarget }) => {
                const ratio = currentTarget.value === '9:16' ? '9:16' : '16:9'
                flowEdit(() => session.setInteractiveAspectRatio(ratio))
              }}>
              <option value="16:9">16:9</option>
              <option value="9:16">9:16</option>
            </select>
          </label>
        )}
        {playback && (
          <InteractivePlayStage manifest={playback.manifest} startAt={playback.startAt}
            playerRef={playerRef} onState={setPlaySnapshot} visible={Boolean(currentFilmNode?.media)} />
        )}
        <Toolbar tab={selection?.type === 'variables' ? 'variables' : undefined} running={Boolean(playback)}
          onAdd={() => addNode()} onJump={() => setTargetDialog('jump')}
          onVariables={() => setSelection({ type: 'variables' })}
          readManifest={() => toFilmManifest(session.getInteractiveProject() ?? project, (sceneId) =>
            sceneVideoAssetId(session.getProductionRollsByScene(sceneId)))}
          onPlay={() => {
            if (playback) {
              setPlayback(null)
              setPlaySnapshot(undefined)
              return
            }
            if (!selectedNode || !startPlay({ flowId: flow.id, nodeId: selectedNode.id })) setTargetDialog('trial')
          }} />
      </section>
      {showInspector && <aside aria-label={playback ? labels.play : inspectorLabel} className="flex min-h-0 min-w-0 flex-col overflow-hidden border-l bg-background max-md:min-h-[24rem] max-md:border-l-0 max-md:border-t">
        {playback ? (
          view && <InteractivePlayPanel view={view} manifest={playback.manifest}
            blocksForNode={playback.blocksForNode} dictionary={entityStore}
            trial pluginIssue={playSnapshot?.pluginIssue}
            onChoose={(edgeId, visit) => playerRef.current?.choose(edgeId, visit)}
            onRestart={() => playerRef.current?.restart()} />
        ) : (
          <div key={JSON.stringify([flow.id, inspectorNode?.id ?? selection?.type])}
            className="min-h-0 flex-1 overflow-auto px-3.5 py-3.5">
            {!inspectorNode && (
              <h2 className="mb-4 text-sm font-semibold">{inspectorLabel}</h2>
            )}
            {inspectorNode?.jumpTarget ? (
              <InteractiveJumpInspector project={project} flow={flow} node={inspectorNode}
                onUpdate={(target) => flowEdit(() => session.updateInteractiveJumpTarget({ flowId: flow.id, nodeId: inspectorNode.id }, target))}
                onOpen={(target) => selectNode(target, true)} />
            ) : inspectorNode ? (
              <InteractiveNodeInspector key={JSON.stringify([flow.id, inspectorNode.id])} project={project} flow={flow}
                node={inspectorNode} scene={scene} previousScene={previousScene} onEdge={selectEdge} onEdgeMenu={openEdgeMenu}
                onUpdate={(patch) => updateNode(inspectorNode.id, patch)}
                onAddEdge={(to, kind) => addEdge({ flowId: flow.id, nodeId: inspectorNode.id }, to, kind)}
                onDefaultRoute={(to) => setDefaultRoute({ flowId: flow.id, nodeId: inspectorNode.id }, to)}
                onResultTarget={(result, to) => setResultTarget({ flowId: flow.id, nodeId: inspectorNode.id }, result, to)}
              />
            ) : (
              <InteractiveVariablePanel project={project} flow={flow} session={{
                upsertInteractiveVariable: (flowId, variable) => session.recordInteractiveEdit(() => session.upsertInteractiveVariable(flowId, variable)),
                removeInteractiveVariable: (flowId, id) => session.recordInteractiveEdit(() => session.removeInteractiveVariable(flowId, id)),
              }} />
            )}
          </div>
        )}
      </aside>}
      {!playback && editedEdge && <InteractiveEdgeEditorDialog key={JSON.stringify([flow.id, editedEdge.id])}
        project={project} flow={flow} edge={editedEdge} onUpdate={updateEdge}
        onClose={() => selectEdge(editedEdge)}
        onResultTarget={(result, to) => setResultTarget(editedEdge.from, result, to)}
        onReorder={(ids) => flowEdit(() => session.reorderInteractiveEdges(editedEdge.from, ids))}
        onTarget={(target) => selectNode(target, true)} />}
      {targetDialog && (
        <NodeTargetDialog key={JSON.stringify([targetDialog, flow.id])} kind={targetDialog} project={project} flowId={flow.id}
          onClose={() => setTargetDialog(null)} onConfirm={(target) => {
            if (targetDialog === 'trial') return startPlay(target)
            if (targetDialog === 'jump') return addNode(target) === true
            return setProjectEntry(target)
          }} />
      )}
      {menuTarget && (
        <CanvasContextMenu open anchor={menuTarget} label={labels.nodeActions} testIdPrefix="interactive"
          onOpenChange={(open) => { if (!open) setNodeMenu(null) }}
          entries={[
            ...(menuNode?.jumpTarget && selectedMenuScene ? [{
              type: 'item', key: 'open-jump-target', label: labels.openJumpTarget, icon: <ArrowUpRight />,
              onSelect: () => selectNode(selectedMenuScene, true),
            }] satisfies CanvasMenuEntry[] : []),
            {
              type: 'item', key: 'play-from-here', label: labels.trialFromHere, icon: <Play />,
              disabled: !selectedMenuScene,
              onSelect: () => startPlay(menuTarget.ref),
            },
            ...(menuTarget && menuNode && isInteractiveSceneNode(menuNode) ? [{
              type: 'item', key: 'set-project-entry',
              label: menuNodeIsEntry ? labels.projectEntryCurrent : labels.setProjectEntry,
              icon: <Flag />, disabled: menuNodeIsEntry,
              onSelect: () => setProjectEntry(menuTarget.ref),
            }] satisfies CanvasMenuEntry[] : []),
            ...(menuNode?.media?.kind === 'video' ? [{
              type: 'item', key: 'open-storyboard', label: labels.openStoryboard, icon: <FilmSlate />,
              onSelect: () => navigate({ name: 'storyboard', dramaId, nodeRef: menuTarget.ref }),
            }] satisfies CanvasMenuEntry[] : []),
            {
              type: 'radio-submenu', key: 'border-color', label: labels.nodeColor, icon: <Swatches />,
              value: borderColor,
              options: colorOptions.map(({ label, value }) => ({
                value, label,
                icon: <span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border border-foreground/20"
                  style={{ backgroundColor: value || undefined }} />,
              })),
              onSelect: (value) => flowEdit(() => session.updateInteractiveNode(menuTarget.ref, { borderColor: value || undefined })),
            },
            { type: 'separator', key: 'delete-separator' },
            {
              type: 'item', key: 'delete-node', label: labels.deleteNode, icon: <Trash />, destructive: true,
              onSelect: () => setPendingDelete(menuTarget.ref),
            },
          ]} />
      )}
      {menuEdge && edgeMenu && (
        <CanvasContextMenu open anchor={edgeMenu} label={labels.edgeActions} testIdPrefix="interactive-edge"
          onOpenChange={(open) => { if (!open) setEdgeMenu(null) }}
          entries={[{
            type: 'item', key: 'edit-edge', label: labels.editEdge,
            onSelect: () => selectEdge(menuEdge, true),
          }, {
            type: 'item', key: 'delete-edge', label: labels.deleteEdge, icon: <Trash />, destructive: true,
            onSelect: () => deleteEdge(menuEdge),
          }]} />
      )}
      {paneMenu && !playback && (
        <CanvasContextMenu open anchor={paneMenu} label={labels.flowActions} testIdPrefix="interactive-pane"
          onOpenChange={(open) => { if (!open) setPaneMenu(null) }}
          entries={[
            {
              type: 'item', key: 'add-scene-node', label: labels.addSceneNode, icon: <Plus />,
              onSelect: () => addNode(),
            },
            {
              type: 'submenu', key: 'add-jump-node', label: labels.addJumpNode, icon: <ArrowUpRight />,
              items: jumpTargetOptions.length
                ? jumpTargetOptions.map((target) => ({
                    key: target.key,
                    label: target.label,
                    icon: <ArrowUpRight />,
                    onSelect: () => addNode(target.ref),
                  }))
                : [{ key: 'no-targets', label: labels.noJumpTargets, disabled: true, onSelect: () => {} }],
            },
            {
              type: 'item', key: 'set-project-entry', label: labels.chooseProjectEntry, icon: <Flag />,
              onSelect: () => setTargetDialog('entry'),
            },
            { type: 'separator', key: 'node-actions-separator' },
            {
              type: 'radio-submenu', key: 'edge-style', label: labels.edgeStyle, icon: <StyleIcon />,
              value: edgeStyle,
              options: [
                { value: 'curve', label: labels.curveStyle, icon: <BezierCurve /> },
                { value: 'rounded', label: labels.roundedStyle, icon: <LineSegments /> },
              ],
              onSelect: (value) => setEdgeStyle(value as InteractiveEdgeStyle),
            },
            { type: 'separator', key: 'history-separator' },
            {
              type: 'item', key: 'undo', label: labels.undo, icon: <ArrowCounterClockwise />,
              shortcut: isMacPlatform() ? '⌘Z' : 'Ctrl+Z',
              disabled: !session.interactiveHistory.canUndo(),
              onSelect: () => applyHistory('undo'),
            },
            {
              type: 'item', key: 'redo', label: labels.redo, icon: <ArrowClockwise />,
              shortcut: isMacPlatform() ? '⇧⌘Z' : 'Ctrl+Y',
              disabled: !session.interactiveHistory.canRedo(),
              onSelect: () => applyHistory('redo'),
            },
          ]} />
      )}
      <Dialog open={Boolean(pendingDeleteNode)} onOpenChange={(open) => { if (!open) setPendingDelete(null) }}>
        {pendingDeleteNode && (
          <DialogContent>
            <DialogTitle>{labels.deleteNodeTitle}</DialogTitle>
            <DialogDescription>
              {pendingDeleteNode.name} · {pendingDeleteNode.jumpTarget
                ? `${labels.deleteJumpWarning} (${pendingDeleteEdges})`
                : `${labels.deleteWarning} (${pendingDeleteEdges} / ${session.getShotsByScene(pendingDeleteNode.sceneId).length})`}
            </DialogDescription>
            <div className="flex justify-end gap-2">
              <DialogClose size="sm">{t('common.cancel')}</DialogClose>
              <DialogClose size="sm" variant="destructive" onClick={() => {
                if (!pendingDelete) return
                flowEdit(() => session.removeInteractiveNode(pendingDelete))
                setPendingDelete(null)
                selectFlow(pendingDelete.flowId)
              }}>{labels.deleteNode}</DialogClose>
            </div>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={Boolean(pendingDeleteFlow) && !playback} onOpenChange={(open) => { if (!open) setPendingDeleteFlowId(undefined) }}>
        {pendingDeleteFlow && (
          <DialogContent>
            <DialogTitle>{labels.deleteFlowTitle}</DialogTitle>
            <DialogDescription>
              <strong className="block text-foreground">{pendingDeleteFlow.name}</strong>
              {labels.deleteFlowWarning}
              {project.entry?.flowId === pendingDeleteFlow.id && <span className="mt-1 block">{labels.deleteFlowEntryWarning}</span>}
            </DialogDescription>
            <div className="flex justify-end gap-2">
              <DialogClose size="sm">{t('common.cancel')}</DialogClose>
              <Button size="sm" variant="destructive" onClick={() => {
                if (!flowEdit(() => session.removeInteractiveFlow(pendingDeleteFlow.id))) return
                setPendingDeleteFlowId(undefined)
                if (pendingDeleteFlow.id === flow.id) {
                  selectFlow(session.getInteractiveProject()?.flows[0]?.id, true)
                }
              }}>{labels.deleteFlow}</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
