import { useCallback, useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from 'react'
import {
  applyNodeChanges, Background, BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, Handle, MarkerType,
  Position, ReactFlow, SelectionMode, useReactFlow, useViewport,
  type ConnectionLineComponentProps, type Edge, type EdgeProps, type Node, type NodeChange,
  type NodeProps, type NodeSelectionChange, type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArrowUpRight, FilmStrip, NotePencil } from '@phosphor-icons/react'
import type { InteractiveEdge, InteractiveFlow, InteractiveProject, NodeRef } from '@dreamloom/script-core'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CanvasZoomControl } from '../production/CanvasZoomControl.js'
import { getInteractiveRoutePath, interactiveEdgeCornerRadius, type InteractiveEdgeStyle } from './interactive-edge-route.js'
import { interactiveResultRoutes } from './interactive-graph.js'
import { describeInteractiveEdge, describeInteractiveRule, useInteractiveLabels } from './interactive-labels.js'

type StoryNode = Node<{
  title: string
  number?: number
  flowName?: string | undefined
  video?: boolean
  entry?: boolean
  ending?: boolean
  visited?: boolean
  current?: boolean
  relation?: 'incoming' | 'outgoing' | undefined
  borderColor?: string | undefined
  external?: NodeRef
  jump?: boolean
}, 'story'>
type StoryEdge = Edge<{
  summary: string
  kind: InteractiveEdge['kind']
  edgeStyle: InteractiveEdgeStyle
  lane: number
  parallelIndex: number
  onSelect: () => void
  onContextMenu?: (event: MouseEvent) => void
}, 'story'>

function NodeCard({ data, selected }: NodeProps<StoryNode>) {
  const labels = useInteractiveLabels()
  const redirect = data.external || data.jump
  const Icon = redirect ? ArrowUpRight : data.video ? FilmStrip : NotePencil
  const borderColor = data.borderColor
  const style: (CSSProperties & { '--interactive-node-color': string }) | undefined = borderColor ? {
    borderColor: 'var(--interactive-node-border-color)',
    '--interactive-node-color': borderColor,
  } : undefined
  return (
    <div className="group/flow w-44" data-testid={data.external ? undefined : data.jump ? 'interactive-jump-card' : 'interactive-node-card'}>
      <div className="mb-1.5 flex h-5 min-w-0 items-center gap-1.5 px-2">
        <Icon aria-hidden={!data.video} aria-label={data.video ? labels.video : undefined}
          className={cn('size-3.5 shrink-0 text-muted-foreground/80 transition-colors duration-150 group-hover/flow:text-foreground', selected && 'text-foreground')} />
        <span className="truncate text-[11px] text-muted-foreground" title={data.flowName}>
          {redirect ? data.flowName ?? labels.missingTarget : String(data.number).padStart(2, '0')}
        </span>
        {(data.entry || data.ending) && (
          <span className="ml-auto flex shrink-0 gap-1.5 text-[10px] text-muted-foreground">
            {data.entry && <span>{labels.projectEntry}</span>}
            {data.ending && <span>{labels.ending}</span>}
          </span>
        )}
      </div>
      <div className={cn(
        'dl-flow-card dl-interactive-flow-card relative flex min-h-14 min-w-0 items-center px-3 text-card-foreground',
        (data.visited || data.relation) && '[border-color:color-mix(in_oklab,var(--primary)_45%,var(--border))]',
        data.current && 'ring-2 ring-ring',
        redirect && '[border-style:dashed]',
      )} style={style}>
        <Handle type="target" position={Position.Left} className="!border-background !bg-primary" isConnectable={!data.external} />
        <span className="min-w-0 truncate text-sm font-medium" title={data.title}>{data.title}</span>
        {!redirect && <Handle type="source" position={Position.Right} className="!border-background !bg-primary" />}
      </div>
    </div>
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
  fromNode, toNode, fromHandle, fromX, fromY, toX, toY, fromPosition, toPosition, connectionLineStyle, edgeStyle,
}: ConnectionLineComponentProps<StoryNode> & { edgeStyle: InteractiveEdgeStyle }) {
  const from = { x: fromX, y: fromY }
  const to = { x: toX, y: toY }
  const [source, target] = fromHandle.type === 'source' ? [from, to] : [to, from]
  const previewPoints = { sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition, targetX: toX, targetY: toY, targetPosition: toPosition }
  const [path] = toNode
    ? getInteractiveRoutePath(source, target, { selfLoop: fromNode.id === toNode.id, style: edgeStyle })
    : edgeStyle === 'rounded'
      ? getSmoothStepPath({ ...previewPoints, borderRadius: interactiveEdgeCornerRadius })
      : getBezierPath(previewPoints)
  return <path className="react-flow__connection-path" d={path} style={connectionLineStyle} strokeLinecap="round" />
}

const nodeTypes = { story: NodeCard }
const edgeTypes = { story: RouteEdge }
const viewportOptions = { minZoom: 0.2, maxZoom: 1.5 }

function FlowZoom({ locked }: { locked: boolean }) {
  const { zoom } = useViewport()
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
  flow, project, selectedNodeIds, selectedEdgeId, visitedNodes, visitedEdges, currentNodeId, focusRequest,
  locked, onNode, onOpenJump, onNodeSelectionChange, onClearSelection, onNodeMenu, onEdgeMenu, onPaneMenu, onEdge, onConnect, onMoveNodes, onAdd,
  edgeStyle,
}: Props) {
  const labels = useInteractiveLabels()
  const { resolvedTheme } = useTheme()
  const selectedNodeId = selectedNodeIds.length === 1 ? selectedNodeIds[0] : undefined
  const renderRoutePreview = useCallback((props: ConnectionLineComponentProps<StoryNode>) => (
    <RoutePreview {...props} edgeStyle={edgeStyle} />
  ), [edgeStyle])
  const pair = useMemo(() => {
    const selected = new Set(selectedNodeIds)
    const flowNames = new Map(project.flows.map(({ id, name }) => [id, name]))
    const nodes: StoryNode[] = flow.nodes.map((node, index) => ({
      id: node.id,
      type: 'story',
      position: { x: node.x, y: node.y },
      selected: selected.has(node.id),
      ariaLabel: node.name,
      ...(!locked && { domAttributes: { 'aria-haspopup': 'menu', 'aria-keyshortcuts': 'Shift+F10' } }),
      data: {
        title: node.name,
        number: index + 1,
        ...(node.jumpTarget && { jump: true, flowName: flowNames.get(node.jumpTarget.flowId) }),
        video: node.media?.kind === 'video',
        entry: project.entry?.flowId === flow.id && project.entry.nodeId === node.id,
        ending: Boolean(node.ending),
        visited: visitedNodes.has(node.id),
        current: node.id === currentNodeId,
        borderColor: node.borderColor,
        relation: flow.edges.some(({ from, to }) => from.nodeId === selectedNodeId && to.flowId === flow.id && to.nodeId === node.id)
          ? 'outgoing'
          : flow.edges.some(({ from, to }) => from.nodeId === node.id && to.flowId === flow.id && to.nodeId === selectedNodeId)
            ? 'incoming'
            : undefined,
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
          position: { x: (origin?.position.x ?? 0) + 270, y: (origin?.position.y ?? 0) + 92 * externalIndex },
          ariaLabel: targetNode?.name ?? labels.missingTarget,
          data: { title: targetNode?.name ?? labels.missingTarget, flowName: targetFlow?.name, external: edge.to },
        })
      }
      const selected = edge.id === selectedEdgeId
      const active = selected || visitedEdges.has(edge.id) || edge.from.nodeId === selectedNodeId
      const color = active ? 'var(--primary)' : 'var(--canvas-edge, var(--muted-foreground))'
      const route = resultRoutes.get(edge.id)
      return {
        id: edge.id, type: 'story', source: edge.from.nodeId, target, selected, selectable: false,
        label: describeInteractiveEdge(edge, labels, route?.sourceId === edge.from.nodeId ? route.label : undefined),
        markerEnd: { type: MarkerType.ArrowClosed, color },
        style: { stroke: color, strokeWidth: active ? 1.8 : 1.2 },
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
  }, [flow, project, selectedNodeIds, selectedNodeId, selectedEdgeId, visitedNodes, visitedEdges, currentNodeId, labels, locked, onEdge, onEdgeMenu, edgeStyle])
  const [nodes, setNodes] = useState(pair.nodes)
  useEffect(() => {
    setNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]))
      return pair.nodes.map((node) => {
        const current = byId.get(node.id)
        return {
          ...node,
          ...(current?.measured && { measured: current.measured }),
          ...(current?.dragging && { position: current.position, dragging: true }),
        }
      })
    })
  }, [pair.nodes])

  function changeNodes(changes: NodeChange<StoryNode>[]) {
    const applicable = changes.filter((change) => change.type === 'position' || change.type === 'dimensions')
    if (applicable.length) setNodes((previous) => applyNodeChanges(applicable, previous))
    if (locked) return
    const selections = changes.filter((change) => change.type === 'select')
    if (selections.length) onNodeSelectionChange(selections)
    const finished = changes.flatMap((change) =>
      change.type === 'position' && change.position && change.dragging === false
        ? [{ id: change.id, x: change.position.x, y: change.position.y }]
        : [])
    if (finished.length) onMoveNodes(finished)
  }

  return (
    <ReactFlow tabIndex={locked ? undefined : 0}
      nodes={nodes} edges={pair.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} connectionLineComponent={renderRoutePreview}
      onNodesChange={changeNodes} nodesDraggable={!locked} nodesConnectable={!locked} deleteKeyCode={null}
      elementsSelectable={!locked} selectionOnDrag={!locked} selectionMode={SelectionMode.Partial}
      multiSelectionKeyCode={['Meta', 'Control']}
      panOnDrag={[1]} panOnScroll panActivationKeyCode="Space"
      onPointerDown={(event) => {
        if (!locked && event.target instanceof Element && event.target.classList.contains('react-flow__pane')) {
          event.currentTarget.focus({ preventScroll: true })
        }
      }}
      onPaneClick={onClearSelection} onSelectionStart={onClearSelection}
      onNodeClick={(event, node) => {
        if (!event.metaKey && !event.ctrlKey) onNode(node.data.external ?? { flowId: flow.id, nodeId: node.id })
      }}
      onNodeDoubleClick={(_event, node) => {
        if (!locked && node.data.jump) onOpenJump({ flowId: flow.id, nodeId: node.id })
      }}
      onKeyDown={(event) => {
        if (locked || (event.key !== 'Enter' && event.key !== ' ') || event.metaKey || event.ctrlKey) return
        const target = event.target
        if (!(target instanceof HTMLElement) || !target.classList.contains('react-flow__node')) return
        const node = nodes.find(({ id }) => id === target.dataset.id)
        if (!node) return
        event.preventDefault()
        onNode(node.data.external ?? { flowId: flow.id, nodeId: node.id })
      }}
      onNodeContextMenu={(event, node) => {
        if (!node.data.external) onNodeMenu(event, { flowId: flow.id, nodeId: node.id })
      }}
      onPaneContextMenu={onPaneMenu} onSelectionContextMenu={onPaneMenu}
      onEdgeClick={(_event, selected) => selected.data?.onSelect()}
      onEdgeContextMenu={(event, edge) => edge.data?.onContextMenu?.(event)}
      onConnect={({ source, target }) => { if (source && target) onConnect(source, target) }}
      nodesFocusable edgesFocusable fitView fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      {...viewportOptions} colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'} proOptions={{ hideAttribution: true }}
      className="bg-muted/25" aria-label={labels.flowCanvas}>
      <Background gap={22} size={1.4} color="var(--canvas-grid-dot, var(--border))" />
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
