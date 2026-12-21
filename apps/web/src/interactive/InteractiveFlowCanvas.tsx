import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import {
  applyNodeChanges, Background, BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, Handle,
  Position, ReactFlow, SelectionMode, useReactFlow, useStore,
  type ConnectionLineComponentProps, type Edge, type EdgeProps, type Node, type NodeChange,
  type NodeProps, type NodeSelectionChange, type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  Article, Cards, Check, Cube, CursorClick, FilmStrip, FlagCheckered, GameController, GitBranch, LinkSimple, LockKey, WaveSine, Path, Play, Stack, TreeStructure,
} from '@phosphor-icons/react'
import { displayBlockText, type SceneId, type ScriptNode, type InteractiveEdge, type InteractiveFlow, type InteractiveProject, type InteractiveTemplate, type NodeRef } from '@dreamloom/script-core'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { VideoThumbnail } from '@/components/VideoThumbnail'
import { useAppRuntime } from '../runtime.js'
import { interactiveVideoAssetRef, interactiveVideoUrl, sceneVideoAssetId } from './interactive-video-source.js'
import { cn } from '@/lib/utils'
import { CanvasZoomControl } from '../production/CanvasZoomControl.js'
import { getInteractiveRoutePath, interactiveEdgeCornerRadius, type InteractiveEdgeStyle } from './interactive-edge-route.js'
import { canvasInteractionsByNode, interactiveResultRoutes } from './interactive-graph.js'
import { describeInteractiveEdge, describeInteractiveRule, useInteractiveLabels } from './interactive-labels.js'

type StoryNode = Node<{
  title: string
  flowName?: string | undefined
  preview?: string | undefined
  videoUrl?: string | undefined
  interactions?: readonly InteractiveTemplate[] | undefined
  entry?: boolean
  ending?: boolean
  visited?: boolean
  current?: boolean
  relation?: 'incoming' | 'outgoing' | undefined
  borderColor?: string | undefined
  external?: NodeRef
} & (
  | { kind: 'video' | 'text-image' | 'jump' | 'external' }
  | { kind: 'realtime'; mode: 'playable' | 'animation' }
), 'story'>
type StoryEdge = Edge<{
  summary: string
  kind: InteractiveEdge['kind']
  edgeStyle: InteractiveEdgeStyle
  lane: number
  parallelIndex: number
  onSelect: () => void
  onContextMenu?: (event: MouseEvent) => void
}, 'story'>

type CanvasBadge = InteractiveTemplate | 'playable' | 'animation'

const interactionBadge = {
  playable: { Icon: GameController, label: 'canvasPlayable' },
  animation: { Icon: WaveSine, label: 'canvasAnimation' },
  choice: { Icon: GitBranch, label: 'canvasChoice' },
  'choice-with-follow-up': { Icon: TreeStructure, label: 'canvasFollowUp' },
  'path-choice': { Icon: Path, label: 'canvasPathChoice' },
  action: { Icon: CursorClick, label: 'videoAction' },
  unlock: { Icon: LockKey, label: 'unlockTemplate' },
  draw: { Icon: Cards, label: 'drawTemplate' },
} as const satisfies Record<CanvasBadge, { Icon: typeof GitBranch; label: keyof ReturnType<typeof useInteractiveLabels> }>

export function InteractiveNodeCard({ data }: Pick<NodeProps<StoryNode>, 'data'>) {
  const labels = useInteractiveLabels()
  const { kind } = data
  const badges = data.kind === 'realtime' ? [data.mode, ...(data.interactions ?? [])] : data.interactions
  const redirect = kind === 'jump' || kind === 'external'
  const { icon: Icon, label } = {
    'text-image': { icon: Article, label: labels.textImageNode },
    realtime: { icon: Cube, label: labels.canvasRealtime },
    video: { icon: FilmStrip, label: labels.video },
    jump: { icon: Stack, label: labels.canvasJumpNode },
    external: { icon: LinkSimple, label: labels.crossFlowNode },
  }[kind]
  const destination = data.flowName ?? labels.missingTarget
  const style: (CSSProperties & { '--interactive-node-color': string }) | undefined = data.borderColor
    ? { '--interactive-node-color': data.borderColor }
    : undefined

  return (
    <div
      className="dl-flow-card dl-interactive-flow-card relative flex flex-col text-card-foreground"
      data-testid={kind === 'external' ? undefined : kind === 'jump' ? 'interactive-jump-card' : 'interactive-node-card'}
      data-kind={kind}
      data-visited={data.visited || undefined} data-current={data.current || undefined} data-relation={data.relation}
      style={style}
    >
      <Handle type="target" position={Position.Left} className="dl-interactive-node-port" isConnectable={!data.external} />
      <div className="dl-interactive-node-header">
        {data.videoUrl && <VideoThumbnail key={data.videoUrl} src={data.videoUrl} lazy className="dl-interactive-node-film" />}
        <span className="dl-interactive-node-type" title={label}>
          <Icon aria-hidden="true" weight="bold" />{label}
        </span>
        <span className="dl-interactive-node-flags">
          {data.entry && <span className="dl-interactive-node-role" title={labels.projectEntry}><Play weight="fill" />{labels.entryTag}</span>}
          {data.ending && <span className="dl-interactive-node-role"><FlagCheckered />{labels.ending}</span>}
          {(data.current || data.visited) && <span className="dl-interactive-node-playback"
            title={data.current ? labels.playingNode : labels.visitedNode} aria-label={data.current ? labels.playingNode : labels.visitedNode}>
            {data.current ? <Play weight="fill" /> : <Check weight="bold" />}
          </span>}
        </span>
      </div>
      <div className="dl-interactive-node-body">
        <div className="dl-interactive-node-title" title={data.title}>{data.title}</div>
        {kind === 'text-image' && data.preview && <div className="dl-interactive-node-excerpt truncate">{data.preview}</div>}
        {redirect ? (
          <div className="dl-interactive-node-destination flex min-w-0 items-center gap-1 text-[11px] leading-3" title={destination}>
            <Stack aria-hidden="true" weight="bold" className="size-2.5 shrink-0" />
            <span className="truncate">{destination}</span>
          </div>
        ) : Boolean(badges?.length) && (
          <div className="dl-interactive-node-badges flex min-w-0 items-center gap-1">
            {badges?.map((kind) => {
              const { Icon, label } = interactionBadge[kind]
              return <span key={kind} data-interaction={kind} className="dl-interactive-node-interaction" title={labels[label]}>
                <Icon aria-hidden="true" weight="bold" className="size-2.5 shrink-0" />
                <span className="truncate">{labels[label]}</span>
              </span>
            })}
          </div>
        )}
      </div>
      {!redirect && <Handle type="source" position={Position.Right} className="dl-interactive-node-port" />}
    </div>
  )
}

const routeColors = {
  idle: 'var(--canvas-edge, var(--muted-foreground))',
  focused: 'var(--foreground)',
  played: 'var(--interactive-play-route)',
} as const

function RouteArrowheads({ prefix }: { prefix: string }) {
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute size-0">
      <defs>
        {Object.entries(routeColors).map(([state, color]) => (
          <marker key={state} id={`${prefix}-${state}`} markerUnits="userSpaceOnUse"
            markerWidth="16" markerHeight="12" refX="16" refY="6" orient="auto-start-reverse">
            <path d="M 0 0 L 13 6 L 0 12 L 3 6 Z" fill={color} />
          </marker>
        ))}
      </defs>
    </svg>
  )
}

function RouteEdge({ id, source, target, sourceX, sourceY, targetX, targetY, markerEnd, style, label, data, selected }: EdgeProps<StoryEdge>) {
  const [path, labelX, labelY] = getInteractiveRoutePath(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
    { lane: data?.lane ?? 0, parallelIndex: data?.parallelIndex ?? 0, selfLoop: source === target, style: data?.edgeStyle ?? 'curve' },
  )
  return (
    <>
      <BaseEdge id={id} path={path} {...(markerEnd ? { markerEnd } : {})} style={{
        ...style,
        strokeLinecap: 'round',
        strokeDasharray: selected ? undefined : data?.kind === 'continue' ? '5 4' : data?.kind === 'result' ? '2 4' : undefined,
      }} />
      <EdgeLabelRenderer>
        <button type="button"
          className={cn('nodrag nopan pointer-events-auto absolute grid max-w-44 rounded-md border bg-background px-1.5 py-0.5 text-center text-xs', selected && 'border-primary')}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          aria-label={data?.summary ? `${label} · ${data.summary}` : undefined}
          aria-keyshortcuts={data?.onContextMenu ? 'Shift+F10' : undefined}
          title={data?.summary || undefined}
          onContextMenu={data?.onContextMenu}
          onClick={data?.onSelect}>
          <span className="truncate font-medium">{label}</span>
          {data?.summary && <span className="truncate text-[10px] text-muted-foreground">{data.summary}</span>}
        </button>
      </EdgeLabelRenderer>
    </>
  )
}

function RoutePreview({
  fromNode, toNode, fromHandle, fromX, fromY, toX, toY, fromPosition, toPosition, connectionLineStyle, edgeStyle, arrow,
}: ConnectionLineComponentProps<StoryNode> & { edgeStyle: InteractiveEdgeStyle; arrow: string }) {
  const from = { x: fromX, y: fromY }
  const to = { x: toX, y: toY }
  const [source, target] = fromHandle.type === 'source' ? [from, to] : [to, from]
  const previewPoints = { sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition, targetX: toX, targetY: toY, targetPosition: toPosition }
  const [path] = toNode
    ? getInteractiveRoutePath(source, target, { selfLoop: fromNode.id === toNode.id, style: edgeStyle })
    : edgeStyle === 'rounded'
      ? getSmoothStepPath({ ...previewPoints, borderRadius: interactiveEdgeCornerRadius })
      : getBezierPath(previewPoints)
  const reverse = !toNode && fromHandle.type === 'target'
  return <path className="react-flow__connection-path" d={path}
    markerStart={reverse ? arrow : undefined} markerEnd={reverse ? undefined : arrow}
    style={{ ...connectionLineStyle, stroke: routeColors.focused }} strokeLinecap="round" />
}

// Project coordinates are shared with the agent and existing saved layouts.
const canvasUnits = { x: 1.375, y: 1.75 }

const nodeTypes = { story: InteractiveNodeCard }
const edgeTypes = { story: RouteEdge }
const viewportOptions = { minZoom: 0.2, maxZoom: 1.5 }
const panButtons = [1]
const multiSelectionKeys = ['Meta', 'Control']
const selectRoute = (_event: MouseEvent, edge: StoryEdge) => edge.data?.onSelect()
const openRouteMenu = (event: MouseEvent, edge: StoryEdge) => edge.data?.onContextMenu?.(event)

function FlowZoom({ locked }: { locked: boolean }) {
  const zoom = useStore((state) => state.transform[2])
  const flow = useReactFlow()
  useEffect(() => {
    if (locked) return
    function handleFit(event: KeyboardEvent) {
      if (!(event.shiftKey && event.code === 'Digit1') || event.metaKey || event.altKey || event.ctrlKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="combobox"], [role="listbox"]')) return
      event.preventDefault()
      void flow.fitView({ padding: 0.2, duration: 180 })
    }
    window.addEventListener('keydown', handleFit)
    return () => window.removeEventListener('keydown', handleFit)
  }, [flow, locked])
  return <CanvasZoomControl {...viewportOptions} zoom={zoom}
    className="absolute bottom-3 left-3 z-10 @max-[560px]:bottom-16"
    testIdPrefix="interactive"
    onFit={() => { void flow.fitView({ padding: 0.2, duration: 180 }) }}
    onZoom={(value) => { void flow.zoomTo(value, { duration: 160 }) }} />
}

function RevealNode({ nodeId, request, playing }: { nodeId: string | undefined; request: number; playing: boolean }) {
  const flow = useReactFlow()
  useEffect(() => {
    if (!nodeId || (!playing && request === 0)) return
    const frame = requestAnimationFrame(() => {
      void flow.fitView({ nodes: [{ id: nodeId }], maxZoom: 1, duration: 180 })
    })
    return () => cancelAnimationFrame(frame)
  }, [flow, nodeId, playing, request])
  return null
}

type Props = {
  blocks: ReadonlyMap<SceneId, readonly ScriptNode[]>
  flow: InteractiveFlow
  project: InteractiveProject
  selectedNodeIds: readonly string[]
  selectedEdgeId?: string | undefined
  visitedNodes: ReadonlySet<string>
  visitedEdges: ReadonlySet<string>
  currentNodeId?: string | undefined
  focusRequest: number
  locked: boolean
  edgeStyle: InteractiveEdgeStyle
  onNode: (ref: NodeRef) => void
  onOpenJump: (ref: NodeRef) => void
  onNodeSelectionChange: (changes: NodeSelectionChange[]) => void
  onClearSelection: () => void
  onNodeMenu: (event: MouseEvent, ref: NodeRef) => void
  onEdgeMenu: (event: MouseEvent, edge: InteractiveEdge) => void
  onPaneMenu: (event: MouseEvent | globalThis.MouseEvent) => void
  onEdge: (edge: InteractiveEdge) => void
  onConnect: (source: string, target: string) => void
  onMoveNodes: (moves: (XYPosition & { id: string })[]) => void
  onAdd: () => void
}

export function InteractiveFlowCanvas({
  blocks, flow, project, selectedNodeIds, selectedEdgeId, visitedNodes, visitedEdges, currentNodeId, focusRequest,
  locked, onNode, onOpenJump, onNodeSelectionChange, onClearSelection, onNodeMenu, onEdgeMenu, onPaneMenu, onEdge, onConnect, onMoveNodes, onAdd,
  edgeStyle,
}: Props) {
  const labels = useInteractiveLabels()
  const { resolvedTheme } = useTheme()
  const { session, entityStore, assetStore } = useAppRuntime()
  const [overview, setOverview] = useState(false)
  const marqueeIds = useRef<Set<string> | null>(null)
  const previews = useMemo(() => new Map(flow.nodes.map((node) => {
    if (node.jumpTarget) return [node.id, {}] as const
    if (node.media) {
      const ref = interactiveVideoAssetRef(node.media, () => sceneVideoAssetId(session.getProductionRollsByScene(node.sceneId)))
      return [node.id, { videoUrl: ref && interactiveVideoUrl(ref, assetStore) }] as const
    }
    const line = blocks.get(node.sceneId)?.find((block) => (block.type === 'action' || block.type === 'dialogue') && block.text.trim())
    return [node.id, { preview: line && displayBlockText(line, entityStore) }] as const
  })), [flow, blocks, session, entityStore, assetStore])
  const selectedNodeId = selectedNodeIds.length === 1 ? selectedNodeIds[0] : undefined
  const arrowPrefix = useId()
  const renderRoutePreview = useCallback((props: ConnectionLineComponentProps<StoryNode>) => (
    <RoutePreview {...props} edgeStyle={edgeStyle} arrow={`url(#${arrowPrefix}-focused)`} />
  ), [edgeStyle, arrowPrefix])
  const pair = useMemo(() => {
    const selected = new Set(selectedNodeIds)
    const flowNames = new Map(project.flows.map(({ id, name }) => [id, name]))
    const interactions = canvasInteractionsByNode(flow)
    const incoming = new Set<string>()
    const outgoing = new Set<string>()
    if (selectedNodeId !== undefined) {
      for (const { from, to } of flow.edges) {
        if (to.flowId !== flow.id) continue
        if (from.nodeId === selectedNodeId) outgoing.add(to.nodeId)
        if (to.nodeId === selectedNodeId) incoming.add(from.nodeId)
      }
    }
    const nodes: StoryNode[] = flow.nodes.map<StoryNode>((node) => ({
      id: node.id,
      type: 'story',
      position: { x: node.x * canvasUnits.x, y: node.y * canvasUnits.y },
      selected: selected.has(node.id),
      ariaLabel: node.name,
      ...(!locked && { domAttributes: { 'aria-haspopup': 'menu', 'aria-keyshortcuts': 'Shift+F10' } }),
      data: {
        title: node.name,
        ...previews.get(node.id),
        ...(node.jumpTarget && { flowName: flowNames.get(node.jumpTarget.flowId) }),
        kind: node.jumpTarget ? 'jump' : node.media?.kind === 'video' ? 'video' : 'text-image',
        interactions: interactions.get(node.id),
        entry: project.entry?.flowId === flow.id && project.entry.nodeId === node.id,
        ending: node.ending !== undefined,
        visited: visitedNodes.has(node.id),
        current: node.id === currentNodeId,
        borderColor: node.borderColor,
        relation: outgoing.has(node.id) ? 'outgoing' : incoming.has(node.id) ? 'incoming' : undefined,
      },
    }))
    const externalCounts = new Map<string, number>()
    const edgesByEndpoints = new Map<string, string[]>()
    const endpointKey = (edge: InteractiveEdge) => JSON.stringify([edge.from.nodeId, edge.to.flowId, edge.to.nodeId])
    for (const edge of flow.edges) {
      const key = endpointKey(edge)
      const siblings = edgesByEndpoints.get(key)
      if (siblings) siblings.push(edge.id)
      else edgesByEndpoints.set(key, [edge.id])
    }
    const resultRoutes = interactiveResultRoutes(flow, labels)
    const scopedVariables = [...project.variables, ...flow.variables]
    const edges: StoryEdge[] = flow.edges.map((edge) => {
      let target = edge.to.nodeId
      const siblings = edgesByEndpoints.get(endpointKey(edge))!
      const siblingIndex = siblings.indexOf(edge.id)
      if (edge.to.flowId !== flow.id) {
        const targetFlow = project.flows.find(({ id }) => id === edge.to.flowId)
        const targetNode = targetFlow?.nodes.find(({ id }) => id === edge.to.nodeId)
        const origin = nodes.find(({ id }) => id === edge.from.nodeId)
        const externalIndex = externalCounts.get(edge.from.nodeId) ?? 0
        externalCounts.set(edge.from.nodeId, externalIndex + 1)
        target = `external:${edge.id}`
        nodes.push({
          id: target, type: 'story', draggable: false, connectable: false, selectable: false,
          position: { x: (origin?.position.x ?? 0) + 360, y: (origin?.position.y ?? 0) + 180 * externalIndex },
          ariaLabel: targetNode?.name ?? labels.missingTarget,
          data: { kind: 'external', title: targetNode?.name ?? labels.missingTarget, flowName: targetFlow?.name, external: edge.to },
        })
      }
      const selected = edge.id === selectedEdgeId
      const state = visitedEdges.has(edge.id) ? 'played'
        : selected || edge.from.nodeId === selectedNodeId ? 'focused' : 'idle'
      const route = resultRoutes.get(edge.id)
      return {
        id: edge.id, type: 'story', source: edge.from.nodeId, target, selected, selectable: false,
        label: describeInteractiveEdge(edge, labels, route?.sourceId === edge.from.nodeId ? route.label : undefined),
        markerEnd: `${arrowPrefix}-${state}`,
        style: { stroke: routeColors[state], strokeWidth: state === 'idle' ? 1.2 : 1.8 },
        data: {
          summary: edge.kind === 'result' ? '' : describeInteractiveRule(edge.rule, scopedVariables, labels),
          kind: edge.kind,
          edgeStyle,
          lane: edge.to.flowId === flow.id ? (siblingIndex - (siblings.length - 1) / 2) * 34 : 0,
          parallelIndex: edge.to.flowId === flow.id ? siblingIndex : 0,
          onSelect: () => onEdge(edge),
          ...(!locked && { onContextMenu: (event: MouseEvent) => onEdgeMenu(event, edge) }),
        },
      }
    })
    return { nodes, edges }
  }, [flow, previews, project, selectedNodeIds, selectedNodeId, selectedEdgeId, visitedNodes, visitedEdges, currentNodeId, labels, locked, onEdge, onEdgeMenu, edgeStyle, arrowPrefix])
  const [nodes, setNodes] = useState(pair.nodes)
  useEffect(() => {
    const marquee = marqueeIds.current
    setNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]))
      return pair.nodes.map((node) => {
        const current = byId.get(node.id)
        return {
          ...node,
          ...(marquee && { selected: marquee.has(node.id) }),
          ...(current?.measured && { measured: current.measured }),
          ...(current?.dragging && { position: current.position, dragging: true }),
        }
      })
    })
  }, [pair.nodes])

  function changeNodes(changes: NodeChange<StoryNode>[]) {
    const marquee = marqueeIds.current
    const applicable = changes.filter((change) => change.type === 'position' || change.type === 'dimensions'
      || (!locked && marquee && change.type === 'select'))
    if (applicable.length) setNodes((previous) => applyNodeChanges(applicable, previous))
    if (locked) return
    const selections = changes.filter((change) => change.type === 'select')
    if (marquee) {
      for (const { id, selected } of selections) {
        if (selected) marquee.add(id)
        else marquee.delete(id)
      }
    } else if (selections.length) onNodeSelectionChange(selections)
    const finished = changes.flatMap((change) =>
      change.type === 'position' && change.position && change.dragging === false
        ? [{ id: change.id, x: change.position.x / canvasUnits.x, y: change.position.y / canvasUnits.y }]
        : [])
    if (finished.length) onMoveNodes(finished)
  }

  function finishMarquee() {
    const ids = marqueeIds.current
    marqueeIds.current = null
    if (!locked && ids?.size) {
      onNodeSelectionChange([...ids].map((id) => ({ id, type: 'select', selected: true })))
    }
  }

  // Keep React Flow's per-node and per-edge wrappers stable during local selection updates.
  const clickNode = useCallback((event: MouseEvent, node: StoryNode) => {
    if (!event.metaKey && !event.ctrlKey) onNode(node.data.external ?? { flowId: flow.id, nodeId: node.id })
  }, [flow.id, onNode])
  const openJump = useCallback((_event: MouseEvent, node: StoryNode) => {
    if (!locked && node.data.kind === 'jump') onOpenJump({ flowId: flow.id, nodeId: node.id })
  }, [flow.id, locked, onOpenJump])
  const openNodeMenu = useCallback((event: MouseEvent, node: StoryNode) => {
    if (!node.data.external) onNodeMenu(event, { flowId: flow.id, nodeId: node.id })
  }, [flow.id, onNodeMenu])

  return (
    <ReactFlow tabIndex={locked ? undefined : 0}
      nodes={nodes} edges={pair.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} connectionLineComponent={renderRoutePreview}
      onNodesChange={changeNodes} nodesDraggable={!locked} nodesConnectable={!locked} deleteKeyCode={null}
      elementsSelectable={!locked} selectionOnDrag={!locked} selectionMode={SelectionMode.Partial}
      multiSelectionKeyCode={multiSelectionKeys}
      panOnDrag={panButtons} panOnScroll panActivationKeyCode="Space"
      onPointerDown={(event) => {
        if (!locked && event.target instanceof Element && event.target.classList.contains('react-flow__pane')) {
          event.currentTarget.focus({ preventScroll: true })
        }
      }}
      onPaneClick={onClearSelection} onSelectionStart={() => {
        marqueeIds.current = new Set()
        onClearSelection()
      }}
      onSelectionEnd={finishMarquee} onPointerCancel={finishMarquee}
      onNodeClick={clickNode} onNodeDoubleClick={openJump}
      onKeyDown={(event) => {
        if (locked || (event.key !== 'Enter' && event.key !== ' ') || event.metaKey || event.ctrlKey) return
        const target = event.target
        if (!(target instanceof HTMLElement) || !target.classList.contains('react-flow__node')) return
        const node = nodes.find(({ id }) => id === target.dataset.id)
        if (!node) return
        event.preventDefault()
        onNode(node.data.external ?? { flowId: flow.id, nodeId: node.id })
      }}
      onNodeContextMenu={openNodeMenu}
      onPaneContextMenu={onPaneMenu} onSelectionContextMenu={onPaneMenu}
      onEdgeClick={selectRoute} onEdgeContextMenu={openRouteMenu}
      onConnect={({ source, target }) => { if (source && target) onConnect(source, target) }}
      nodesFocusable edgesFocusable fitView fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      {...viewportOptions} colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'} proOptions={{ hideAttribution: true }}
      onMove={(_event, viewport) => setOverview(viewport.zoom < 0.6)}
      className={cn('dl-interactive-canvas', overview && 'dl-interactive-overview')} aria-label={labels.flowCanvas}>
      <RouteArrowheads prefix={arrowPrefix} />
      <Background gap={18} size={1} color="color-mix(in srgb, var(--canvas-grid-dot, var(--border)) 48%, transparent)" />
      <FlowZoom locked={locked} />
      <RevealNode nodeId={currentNodeId ?? selectedNodeId} request={focusRequest} playing={locked} />
      {!flow.nodes.length && (
        <div className="pointer-events-none absolute inset-0 z-5 grid place-items-center">
          <Button type="button" variant="outline" className="pointer-events-auto" onClick={onAdd}>
            {labels.addFirstNode}
          </Button>
        </div>
      )}
    </ReactFlow>
  )
}
