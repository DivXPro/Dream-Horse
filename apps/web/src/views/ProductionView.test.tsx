import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Group as KonvaGroup } from 'konva/lib/Group'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ThemeProvider } from 'next-themes'
import type { Edge, Node, OnBeforeDelete, OnNodesChange, Viewport } from '@xyflow/react'
import {
  createEpisode,
  createId,
  createMemoryEntityStore,
  createDramaSession,
  DramaSnapshotSchema,
  seedFeatureFilm,
  seedFeatureFilmEntities,
  setSceneOmitted,
} from '@dreamloom/script-core'
import type {
  EntityStore,
  InteractiveProject,
  ProductionFieldNode,
  ProductionImageNode,
  ProductionLabelNode,
  ProductionRoll,
  ProductionShot,
  ProductionTextNode,
  SceneId,
  Shot,
  DramaSession,
} from '@dreamloom/script-core'
import { ProductionView } from './ProductionView.js'
import { StoryboardCanvasView } from './StoryboardCanvasView.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import type { VideoGenJobDto, VideoGenProviderDto } from '../videogen/api.js'
import type { ImageGenJobDto, ImageGenProviderDto } from '../imagegen/api.js'
import { createProductionPositionStore, type ProductionPosition } from '../production/position.js'
import { AGENT_PROMPT_EVENT } from '../agent/prompt-request.js'
import { getI18n } from '../i18n/index.js'
import { toast } from 'sonner'
import { WorkspaceRealtime } from '../realtime/WorkspaceRealtime.js'
import { mockWorkspaceEvents } from '../../test/mockWorkspaceEvents.js'

const xyflowMocks = vi.hoisted(() => ({
  updateNodeInternals: vi.fn(),
  connectionHandlers: vi.fn(),
  viewportChangeHandler: vi.fn<(handler?: (viewport: Viewport) => void) => void>(),
  canvasCommit: vi.fn<(nodes: Node[], onNodesChange?: OnNodesChange) => void>(),
  fitView: vi.fn(),
  zoomTo: vi.fn(),
  dragNode: undefined as undefined | ((nodeId: string, position: { x: number; y: number }) => void),
}))

const konvaMocks = vi.hoisted(() => ({
  findOne: vi.fn<(selector: string) => KonvaGroup | null>(),
  transformerNodes: vi.fn<(nodes: KonvaGroup[]) => void>(),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

vi.mock('react-konva', async () => {
  const React = await import('react')
  const Stage = React.forwardRef(function Stage(
    props: { children?: React.ReactNode },
    ref,
  ) {
    React.useImperativeHandle(ref, () => ({
      toDataURL: () => 'data:image/png;base64,AAAA',
      draw: () => undefined,
      findOne: konvaMocks.findOne,
      getIntersection: () => null,
      getPointerPosition: () => null,
    }))
    return (
      <div data-testid="konva-stage">
        <canvas />
        {props.children}
      </div>
    )
  })
  const Group = ({
    children,
    name,
    clipWidth,
    clipHeight,
  }: {
    children?: React.ReactNode
    name?: string
    clipWidth?: number
    clipHeight?: number
  }) => (
    <div
      data-konva-group={name}
      data-clip-width={clipWidth}
      data-clip-height={clipHeight}
    >
      {children}
    </div>
  )
  const Transformer = React.forwardRef(function Transformer(_props, ref) {
    React.useImperativeHandle(ref, () => ({
      nodes: konvaMocks.transformerNodes,
      getLayer: () => null,
      visible: () => true,
    }))
    return null
  })
  const Rect = React.forwardRef(function Rect(props: {
    name?: string
    onTransformStart?(): void
    onTransform?(): void
    onTransformEnd?(): void
  }, ref) {
    const [node] = React.useState(() => new KonvaGroup({ name: props.name ?? '' }))
    React.useImperativeHandle(ref, () => node)
    return props.name === 'image-editor-selection-bounds' ? (
      <div
        data-testid={props.name}
        onMouseDown={props.onTransformStart}
        onMouseMove={props.onTransform}
        onMouseUp={props.onTransformEnd}
      />
    ) : null
  })
  return {
    Stage,
    Layer: Group,
    Group,
    Rect,
    Ellipse: () => null,
    Image: () => null,
    Text: () => null,
    Line: () => null,
    Transformer,
  }
})

// jsdom 里 React Flow 真身无法布局(需要 ResizeObserver/DOM 测量),
// 用渲染节点组件的桩替代;节点组件本身仍走完整逻辑。
vi.mock('@xyflow/react', async (importOriginal) => {
  const React = await import('react')
  const { applyNodeChanges } = await importOriginal<typeof import('@xyflow/react')>()
  const NodeIdContext = React.createContext<string | null>(null)
  type MockFlowNode = Node & { type: string }

  return {
  ReactFlow: ({
    nodes,
    nodeTypes,
    colorMode,
    edges,
    onNodeDragStop,
    onNodesDelete,
    onBeforeDelete,
    onNodesChange,
    onInit,
    onConnect,
    onEdgesDelete,
    onNodeContextMenu,
    onPaneContextMenu,
    onEdgeContextMenu,
    onSelectionContextMenu,
    isValidConnection,
    onConnectStart,
    onConnectEnd,
    nodesConnectable,
    selectionOnDrag,
    selectionMode,
    selectionKeyCode,
    panOnDrag,
    panOnScroll,
    panActivationKeyCode,
    zoomOnPinch,
    zoomOnScroll,
    deleteKeyCode,
    defaultViewport,
    fitView,
    onViewportChange,
    children,
  }: {
    nodes: MockFlowNode[]
    nodeTypes: Record<string, React.ComponentType<{ data: unknown; selected?: boolean | undefined }>>
    colorMode?: string
    edges: {
      id: string
      source: string
      target: string
      type?: string
      selectable?: boolean
      deletable?: boolean
      targetHandle?: string
      style?: { strokeWidth?: number; strokeDasharray?: string; opacity?: number }
      markerStart?: unknown
      markerEnd?: unknown
    }[]
    onNodeDragStop?: (event: unknown, node: MockFlowNode, draggedNodes: MockFlowNode[]) => void
    onNodesDelete?: (nodes: MockFlowNode[]) => void
    onBeforeDelete?: OnBeforeDelete<MockFlowNode, Edge>
    onNodesChange?: OnNodesChange
    onInit?: (instance: {
      screenToFlowPosition(position: { x: number; y: number }): { x: number; y: number }
      fitView(options?: unknown): void
    }) => void
    onConnect?: (connection: { source: string; target: string; targetHandle: string }) => void
    onEdgesDelete?: (deleted: { source: string; target: string }[]) => void
    onNodeContextMenu?: (event: React.MouseEvent, node: MockFlowNode) => void
    onPaneContextMenu?: (event: React.MouseEvent) => void
    onEdgeContextMenu?: (
      event: React.MouseEvent,
      edge: { id: string; source: string; target: string },
    ) => void
    onSelectionContextMenu?: (event: React.MouseEvent, nodes: MockFlowNode[]) => void
    isValidConnection?: (connection: {
      source: string
      target: string
      targetHandle: string
    }) => boolean
    onConnectStart?: () => void
    onConnectEnd?: () => void
    nodesConnectable?: boolean
    selectionOnDrag?: boolean
    selectionMode?: string
    selectionKeyCode?: string | null
    panOnDrag?: boolean | number[]
    panOnScroll?: boolean
    panActivationKeyCode?: string | null
    zoomOnPinch?: boolean
    zoomOnScroll?: boolean
    deleteKeyCode?: string | string[] | null
    defaultViewport?: Viewport
    fitView?: boolean
    onViewportChange?: (viewport: Viewport) => void
    children?: React.ReactNode
  }) => {
    const [initialView] = React.useState(() => ({ defaultViewport, fitView }))
    React.useLayoutEffect(() => { xyflowMocks.canvasCommit(nodes, onNodesChange) })
    xyflowMocks.connectionHandlers({ onConnect, isValidConnection })
    xyflowMocks.viewportChangeHandler(onViewportChange)
    React.useEffect(() => {
      onInit?.({
        screenToFlowPosition: ({ x, y }) => ({ x: x - 20, y: y - 30 }),
        fitView: xyflowMocks.fitView,
      })
    }, [onInit])
    xyflowMocks.dragNode = (nodeId, position) => {
      const node = nodes.find((item) => item.id === nodeId)
      if (!node) return
      const moved = { ...node, position }
      onNodeDragStop?.(null, moved, [moved])
    }
    const fakeContextMenuEvent = {
      clientX: 120,
      clientY: 80,
      preventDefault: () => {},
      stopPropagation: () => {},
    } as unknown as React.MouseEvent
    const imageTargets = nodes.filter((node) => node.type === 'image')
    const shootTarget = nodes.find((node) => node.id === 'shoot' && node.connectable === true)
    const connectionTargets =
      shootTarget === undefined ? imageTargets : [...imageTargets, shootTarget]
    const connectionTests = nodes
      .filter((node) => node.connectable === true)
      .flatMap((source) => {
        const separator = source.id.indexOf(':')
        const kind = separator > 0 ? source.id.slice(0, separator) : ''
        return connectionTargets.map((target) => {
          const targetHandle = kind
          const connection = { source: source.id, target: target.id, targetHandle }
          const mismatch = {
            ...connection,
            targetHandle: kind === 'image' ? 'character' : 'image',
          }
          return {
            source,
            target,
            connection,
            mismatch,
            valid: isValidConnection?.(connection) ?? true,
          }
        })
      })

    return (
      <div
        data-testid="react-flow"
        data-colormode={colorMode ?? 'system'}
        data-nodes-connectable={nodesConnectable}
        data-selection-on-drag={selectionOnDrag}
        data-selection-mode={selectionMode}
        data-selection-key={selectionKeyCode}
        data-pan-on-drag={JSON.stringify(panOnDrag)}
        data-pan-on-scroll={panOnScroll}
        data-pan-activation-key={panActivationKeyCode}
        data-zoom-on-pinch={zoomOnPinch}
        data-zoom-on-scroll={zoomOnScroll}
        data-delete-key={JSON.stringify(deleteKeyCode)}
        data-initial-viewport={JSON.stringify(initialView.defaultViewport) ?? ''}
        data-initial-fit-view={initialView.fitView}
      >
        <button
          type="button"
          data-testid="rf-connect-start"
          onClick={() => onConnectStart?.()}
        >
          开始连线
        </button>
        <button
          type="button"
          data-testid="rf-connect-end"
          onClick={() => onConnectEnd?.()}
        >
          结束连线
        </button>
        <button
          type="button"
          data-testid="rf-pane-context"
          onClick={() => onPaneContextMenu?.(fakeContextMenuEvent)}
        >
          画布右键
        </button>
        <button
          type="button"
          data-testid="rf-selection-context"
          onClick={() =>
            onSelectionContextMenu?.(
              fakeContextMenuEvent,
              nodes.filter((node) => node.selected === true),
            )
          }
        >
          选区右键
        </button>
        <button
          type="button"
          data-testid="rf-drag-selection-stop"
          onClick={() => {
            const selected = nodes
              .filter((node) => node.selected === true)
              .map((node) => ({
                ...node,
                position: { x: node.position.x + 100, y: node.position.y + 50 },
              }))
            if (selected.length > 0) {
              onNodeDragStop?.(null, selected[0]!, selected)
            }
          }}
        >
          拖动所选
        </button>
        <button
          type="button"
          data-testid="rf-delete-group-with-children"
          onClick={async () => {
            const parent = nodes.find((node) => node.type === 'field')
            if (!parent) return
            const candidates = nodes.filter(
              (node) => node.id === parent.id || node.parentId === parent.id,
            )
            const result = await onBeforeDelete?.({ nodes: candidates, edges: [] })
            if (result === false) return
            const allowed = result === true || result === undefined
              ? { nodes: candidates, edges: [] }
              : result
            onNodesDelete?.(allowed.nodes)
          }}
        >
          删除含子节点的分组
        </button>
        {edges.map((edge) => (
          <div
            key={edge.id}
            data-testid={`rf-edge-${edge.id}`}
            data-type={edge.type ?? 'default'}
            data-selectable={edge.selectable}
            data-deletable={edge.deletable}
            data-target-handle={edge.targetHandle}
            data-stroke-width={edge.style?.strokeWidth}
            data-stroke-dasharray={edge.style?.strokeDasharray}
            data-opacity={edge.style?.opacity}
            data-marker-start={edge.markerStart === undefined ? undefined : JSON.stringify(edge.markerStart)}
            data-marker-end={edge.markerEnd === undefined ? undefined : JSON.stringify(edge.markerEnd)}
          >
            {edge.deletable === true && (
              <>
                <button
                  type="button"
                  data-testid={`rf-delete-${edge.id}`}
                  onClick={() => onEdgesDelete?.([edge])}
                >
                  删除连线
                </button>
                <button
                  type="button"
                  data-testid={`rf-context-edge-${edge.id}`}
                  onClick={() => onEdgeContextMenu?.(fakeContextMenuEvent, edge)}
                >
                  连线右键
                </button>
              </>
            )}
          </div>
        ))}
        {connectionTests.map(({ source, target, connection, mismatch, valid }) => (
          <span key={`${source.id}->${target.id}`}>
            <button
              type="button"
              data-testid={`rf-connect-${source.id}->${target.id}`}
              data-valid={valid}
              onClick={() => onConnect?.(connection)}
            >
              连接
            </button>
            <button
              type="button"
              data-testid={`rf-connect-mismatch-${source.id}->${target.id}`}
              onClick={() => onConnect?.(mismatch)}
            >
              错误类型连接
            </button>
          </span>
        ))}
        {nodes.map((node) => {
          const NodeComponent = nodeTypes[node.type]!
          return (
            <div
              key={node.id}
              className="react-flow__node"
              data-testid={`rf-node-${node.id}`}
              data-id={node.id}
              data-x={node.position.x}
              data-y={node.position.y}
              data-selected={node.selected === true}
              data-connectable={node.connectable}
            >
              <NodeIdContext.Provider value={node.id}>
                <NodeComponent data={node.data} selected={node.selected} />
              </NodeIdContext.Provider>
              <button
                type="button"
                data-testid={`rf-select-${node.id}`}
                onClick={() =>
                  onNodesChange?.([{ id: node.id, type: 'select', selected: true }])
                }
              >
                选中节点
              </button>
              <button
                type="button"
                data-testid={`rf-drag-stop-${node.id}`}
                onClick={() => {
                  const draggedNode = {
                    ...node,
                    position: { x: 460, y: 140 },
                  }
                  onNodeDragStop?.(null, draggedNode, [draggedNode])
                }}
              >
                拖动结束
              </button>
              <button
                type="button"
                data-testid={`rf-context-node-${node.id}`}
                onClick={() => onNodeContextMenu?.(fakeContextMenuEvent, node)}
              >
                节点右键
              </button>
              <button
                type="button"
                data-testid={`rf-delete-node-${node.id}`}
                onClick={() => onNodesDelete?.([node])}
              >
                删除节点
              </button>
            </div>
          )
        })}
        {children}
      </div>
    )
  },
  Background: () => null,
  ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  useInternalNode: () => ({ measured: { width: 288, height: 80 } }),
  useReactFlow: () => ({
    viewportInitialized: true,
    getZoom: () => 1,
    fitView: xyflowMocks.fitView,
    zoomTo: xyflowMocks.zoomTo,
  }),
  useNodeId: () => React.useContext(NodeIdContext),
  useUpdateNodeInternals: () => xyflowMocks.updateNodeInternals,
  Handle: ({
    id,
    type,
    className,
    children,
    isConnectable: _isConnectable,
    ...rest
  }: {
    id?: string
    type?: string
    className?: string
    children?: React.ReactNode
    isConnectable?: boolean
    [key: `data-${string}`]: string | undefined
  }) => (
    <div
      data-testid={id ? `rf-handle-${id}` : `rf-handle-${type}`}
      data-handle-id={id}
      data-handle-type={type}
      className={className}
      {...rest}
    >
      {children}
    </div>
  ),
  NodeToolbar: ({
    children,
    className,
    isVisible = true,
    position,
    offset,
    align,
    nodeId,
    ...rest
  }: {
    children?: React.ReactNode
    className?: string
    isVisible?: boolean
    position?: string
    offset?: number
    align?: string
    nodeId?: string | string[]
    [key: `data-${string}`]: string | undefined
  }) => {
    if (!isVisible) return null
    return (
      <div
        className={className}
        data-node-toolbar-position={position}
        data-node-toolbar-offset={offset}
        data-node-toolbar-align={align}
        data-node-toolbar-node-id={Array.isArray(nodeId) ? nodeId.join(',') : nodeId}
        {...rest}
      >
        {children}
      </div>
    )
  },
  NodeResizer: ({
    isVisible,
    onResizeEnd,
  }: {
    isVisible?: boolean
    onResizeEnd?: (
      event: unknown,
      params: { x: number; y: number; width: number; height: number },
    ) => void
  }) => {
    if (!isVisible) return null
    return (
      <button
        type="button"
        data-testid="rf-node-resizer"
        onClick={() => onResizeEnd?.(null, { x: 40, y: 60, width: 720, height: 460 })}
      >
        调整分组大小
      </button>
    )
  },
  Position: { Top: 'top', Left: 'left', Right: 'right' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
  BackgroundVariant: { Dots: 'dots' },
  SelectionMode: { Full: 'full', Partial: 'partial' },
  applyNodeChanges,
  }
})

afterEach(cleanup)
afterEach(() => {
  vi.unstubAllGlobals()
  konvaMocks.findOne.mockReset()
  konvaMocks.transformerNodes.mockClear()
  xyflowMocks.viewportChangeHandler.mockClear()
  xyflowMocks.canvasCommit.mockClear()
  xyflowMocks.fitView.mockClear()
  xyflowMocks.zoomTo.mockClear()
  xyflowMocks.dragNode = undefined
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('dreamloom:production-viewport:')) localStorage.removeItem(key)
  }
})

beforeEach(() => {
  location.hash = '#/dramas/drama_test/production'
})

/** fixture 三场的标题。 */
const SCENE_HEADINGS = ['内景. 旧货码头 - 夜', '外景. 茶馆后门 - 日', '内景. 旧货码头 - 黄昏']

function makeWorld(interactiveProject?: InteractiveProject) {
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId: 'drama_test', interactiveProject })
  const entityStore = createMemoryEntityStore(seedFeatureFilmEntities())
  // scene_001 的剧本分镜:@林萧,出场角色推导需要它。
  session.upsertShot({
    id: createId('shot') as Shot['id'],
    episodeId: 'episode_001' as Shot['episodeId'],
    sceneId: 'scene_001' as Shot['sceneId'],
    order: 0,
    description: '林萧提着灯穿过码头',
    mentions: [{ characterId: 'character_001' as never, index: 0 }],
    createdAt: 1,
  })
  return { session, entityStore }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const VIDEO_CAPABILITIES = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '9:16', '1:1'],
  durationRange: [4, 15],
  resolutions: ['720p', '1080p'],
  maxFrames: 2,
  frameInput: 'url',
  supports: {
    seed: true,
    negativePrompt: false,
    watermark: true,
    audio: true,
    cameraFixed: true,
    lastFrame: true,
    keyframes: false,
  },
  execution: 'async',
}

const VIDEO_PROVIDERS = {
  providers: [
    {
      id: 'seedance',
      capabilities: VIDEO_CAPABILITIES,
      modelModes: [
        {
          id: 'standard',
          label: 'Standard',
          model: 'doubao-seedance-2-5-260628',
          available: true,
          capabilities: VIDEO_CAPABILITIES,
        },
        {
          id: 'pro',
          label: 'Pro',
          model: null,
          available: false,
          capabilities: VIDEO_CAPABILITIES,
        },
      ],
    },
  ],
  defaultProvider: 'seedance',
}

function videoProvidersWithReferences(
  options: { mixedReferences?: boolean; maxReferenceImages?: number; durationRange?: [number, number] } = {},
) {
  const providers = structuredClone(VIDEO_PROVIDERS) as {
    providers: VideoGenProviderDto[]
    defaultProvider: string
  }
  for (const provider of providers.providers) {
    provider.capabilities = {
      ...provider.capabilities,
      maxReferenceImages: options.maxReferenceImages ?? 4,
      supports: { ...provider.capabilities.supports, mixedReferences: options.mixedReferences ?? true },
    }
    provider.modelModes = provider.modelModes.map((mode) => ({
      ...mode,
      capabilities: {
        ...mode.capabilities,
        durationRange: options.durationRange ?? mode.capabilities.durationRange,
        maxReferenceImages: options.maxReferenceImages ?? 4,
        supports: { ...mode.capabilities.supports, mixedReferences: options.mixedReferences ?? true },
      },
    }))
  }
  return providers
}

const IMAGE_CAPABILITIES = {
  modes: ['text_to_image', 'image_to_image'],
  sizeHandling: 'arbitrary',
  maxReferences: 3,
  supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
  execution: 'sync',
} satisfies ImageGenProviderDto['capabilities']

const IMAGE_MODEL_PROVIDERS = {
  defaultProvider: 'openai',
  providers: [
    {
      id: 'openai',
      label: 'Primary Images',
      capabilities: IMAGE_CAPABILITIES,
      defaultModel: 'standard',
      models: [{ id: 'standard', label: 'Standard Image' }],
    },
    {
      id: 'alternate',
      supplier: { id: 'image-supplier', label: 'Alternate Images' },
      capabilities: IMAGE_CAPABILITIES,
      defaultModel: 'fast',
      models: [
        { id: 'fast', label: 'Fast Image' },
        {
          id: 'detail',
          label: 'Detailed Image',
          capabilities: {
            ...IMAGE_CAPABILITIES,
            modes: ['text_to_image', 'image_to_image', 'edit'],
            maxReferences: 1,
            supports: { ...IMAGE_CAPABILITIES.supports, mask: true },
          },
        },
        {
          id: 'text-only',
          label: 'Text-only Image',
          capabilities: { ...IMAGE_CAPABILITIES, modes: ['text_to_image'] },
        },
      ],
    },
  ],
} satisfies { providers: ImageGenProviderDto[]; defaultProvider: string }

/** Fake fetch covering both gen APIs; the POST echo carries the submitted body
 * as `request` so the hook indexes the new job under its rollId/refId. */
function fakeApi(
  videoJobsList: () => VideoGenJobDto[],
  videoProviders = VIDEO_PROVIDERS,
  imageMaxReferences = 3,
  imageJobsList: () => ImageGenJobDto[] = () => [],
  imageProviders: boolean | { providers: ImageGenProviderDto[]; defaultProvider: string } = false,
) {
  const imageMaskSupport = imageProviders === true
  const calls: { url: string; body?: Record<string, unknown> }[] = []
  const imageJobsById = new Map<string, ImageGenJobDto>()
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
    calls.push({ url: u, ...(body !== undefined ? { body } : {}) })
    if (u.endsWith('/video-gen/preflight')) return json({ ready: true })
    if (u.includes('/video-gen/providers')) return json(videoProviders)
    if (u.includes('/image-gen/providers')) return json(typeof imageProviders === 'object' ? imageProviders : {
      providers: [{
        id: 'fake',
        capabilities: {
          modes: imageMaskSupport
            ? ['text_to_image', 'image_to_image', 'edit']
            : ['text_to_image', 'image_to_image'],
          sizeHandling: 'arbitrary',
          maxReferences: imageMaxReferences,
          supports: {
            seed: false,
            negativePrompt: false,
            watermark: false,
            mask: imageMaskSupport,
            series: false,
          },
          execution: 'sync',
        },
      }],
      defaultProvider: 'fake',
    })
    if (u.includes('/video-gen/jobs?')) return json({ jobs: videoJobsList() })
    if (u.includes('/image-gen/jobs?')) return json({ jobs: imageJobsList() })
    if (
      (u.includes('/image-gen/agent-jobs') || u.endsWith('/image-gen/jobs')) &&
      init?.method === 'POST'
    ) {
      const job: ImageGenJobDto = {
        id: 'ijob_new', dramaId: 'ws', provider: 'fake', model: null,
        status: 'running', request: body, assetIds: null, error: null,
        createdAt: 100, updatedAt: 100,
      } as ImageGenJobDto
      imageJobsById.set(job.id, job)
      return json({ job })
    }
    const imageJob = u.match(/\/image-gen\/jobs\/([^/?]+)$/)
    if (imageJob && (init?.method === undefined || init.method === 'GET')) {
      const job = imageJobsById.get(imageJob[1]!)
      if (job) {
        return json({
          job: { ...job, status: 'succeeded', assetIds: ['asset_generated'] },
        })
      }
    }
    if ((u.includes('/video-gen/jobs') || u.includes('/video-gen/agent-jobs')) && init?.method === 'POST') {
      return json({
        job: {
          id: 'vjob_new',
          dramaId: 'ws',
          provider: 'seedance',
          model: null,
          status: 'running',
          request: body,
          assetIds: null,
          lastFrameAssetId: null,
          error: null,
          createdAt: 100,
          updatedAt: 100,
        },
      })
    }
    throw new Error(`unexpected request: ${u}`)
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

function fakeImageModelApi() {
  return fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], IMAGE_MODEL_PROVIDERS)
}

function delayedProviders(fetchFn: typeof fetch) {
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  const delayed = (async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).includes('/providers')) await pending
    return fetchFn(...args)
  }) as typeof fetch
  return { fetchFn: delayed, release }
}

function sceneJob(over: Partial<VideoGenJobDto>): VideoGenJobDto {
  return {
    id: 'vjob_x',
    dramaId: 'ws',
    provider: 'seedance',
    model: null,
    status: 'succeeded',
    request: {
      prompt: 'p',
      mode: 'image_to_video',
      aspectRatio: '16:9',
      durationSec: 15,
      resolution: '720p',
      sceneId: 'scene_001',
    },
    assetIds: ['asset_vid1'],
    lastFrameAssetId: null,
    error: null,
    createdAt: 50,
    updatedAt: 50,
    ...over,
  }
}

function renderView(
  session: DramaSession,
  entityStore: EntityStore,
  gen?: {
    fetchFn: typeof fetch
    upload?: AppRuntime['assetStore']['upload']
    assetUrl?: AppRuntime['assetStore']['url']
    realtime?: boolean
  },
  productionPosition?: AppRuntime['productionPosition'],
  view = <ProductionView />,
) {
  const runtime: AppRuntime = {
    dramaId: 'drama_test',
    session,
    entityStore,
    ...(productionPosition ? { productionPosition } : {}),
    assetStore: {
      upload: gen?.upload ?? (async () => ({ assetId: 'asset_test' })),
      url: gen?.assetUrl ?? ((assetId: string) => `/api/assets/${assetId}`),
    },
    persistence: {
      flush: async () => {},
      getStatus: () => ({ state: 'idle' }) as never,
      dispose: () => {},
    },
    ...(gen
      ? {
          videoGen: { baseUrl: '/api', dramaId: 'ws', fetchFn: gen.fetchFn },
          imageGen: { baseUrl: '/api', dramaId: 'ws', fetchFn: gen.fetchFn },
        }
      : {}),
  }
  return render(
    <AppRuntimeContext.Provider value={runtime}>
      {gen?.realtime ? <WorkspaceRealtime eventsUrl="/events">{view}</WorkspaceRealtime> : view}
    </AppRuntimeContext.Provider>,
  )
}

test('a storyboard canvas shot submits its saved image model with the interactive project frame size', async () => {
  const { session, entityStore } = makeWorld({ aspectRatio: '9:16', variables: [], flows: [] })
  const shot = session.getShotsByScene('scene_001' as SceneId)[0]!
  const api = fakeImageModelApi()
  renderView(session, entityStore, api, undefined, (
    <StoryboardCanvasView
      episodeId={shot.episodeId}
      sceneId={shot.sceneId}
      focusShotId={shot.id}
      onSceneChange={() => {}}
    />
  ))

  const card = await screen.findByTestId(`canvas-card-${shot.id}`)
  const picker = await within(card).findByRole('button', { name: '选择模型' })
  expect(picker).toHaveTextContent(/^$/)
  expect(picker.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
  fireEvent.click(picker)
  const standard = await screen.findByRole('menuitemradio', { name: 'Standard Image' })
  expect(standard.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Detailed Image' }))
  const saved = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  expect(saved.getShot(shot.id)?.modelSelection).toEqual({ provider: 'alternate', model: 'detail' })

  fireEvent.click(within(card).getByTestId('shot-image-gen'))
  await waitFor(() => expect(api.calls.find((call) => call.url.includes('/image-gen/agent-jobs'))?.body).toMatchObject({
    provider: 'alternate',
    model: 'detail',
    targetAssetType: 'storyboard_shot',
    refId: shot.id,
    size: { width: 1080, height: 1920 },
  }))
})

test.each(['卡片按钮', '右键菜单'])('分镜卡有图时从%s重抽直接提交', async (entry) => {
  const { session, entityStore } = makeWorld()
  const shot = session.getShotsByScene('scene_001' as SceneId)[0]!
  session.upsertShot({ ...shot, assetId: 'asset_original' })
  const api = fakeImageModelApi()
  renderView(session, entityStore, api, undefined, (
    <StoryboardCanvasView episodeId={shot.episodeId} sceneId={shot.sceneId} focusShotId={shot.id} />
  ))

  const card = await screen.findByTestId(`canvas-card-${shot.id}`)
  const generate = within(card).getByTestId('shot-image-gen')
  await waitFor(() => expect(generate).toBeEnabled())
  if (entry === '右键菜单') {
    fireEvent.contextMenu(within(card).getByTestId('image-area'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '生成图片' }))
  } else {
    fireEvent.click(generate)
  }

  await waitFor(() => expect(api.calls.filter((call) => call.url.endsWith('/image-gen/agent-jobs'))).toEqual([
    expect.objectContaining({
      body: expect.objectContaining({
        targetAssetType: 'storyboard_shot',
        refId: shot.id,
        binding: { entity: 'shot', entityId: shot.id, sceneId: shot.sceneId },
      }),
    }),
  ]))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
})

test('storyboard canvas hides and restores shot text while keeping 3D stills accessible', async () => {
  const { session, entityStore } = makeWorld()
  const shot = session.getShotsByScene('scene_001' as SceneId)[0]!
  const api = fakeImageModelApi()
  renderView(session, entityStore, api, undefined, (
    <StoryboardCanvasView
      episodeId={shot.episodeId}
      sceneId={shot.sceneId}
      focusShotId={shot.id}
      onSceneChange={() => {}}
    />
  ))

  const card = await screen.findByTestId(`canvas-card-${shot.id}`)
  expect(within(card).getByTestId('shot-body-container')).toBeVisible()
  expect(within(card).getByRole('button', { name: '更多' })).toBeVisible()

  const textSwitch = screen.getByRole('switch', { name: '分镜文字' })
  expect(textSwitch).toBeChecked()
  fireEvent.click(textSwitch)

  expect(within(card).queryByTestId('shot-body-container')).toBeNull()
  fireEvent.click(within(card).getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '3D 截图' }))
  const stagePicker = await screen.findByRole('dialog', { name: '3D 截图' })
  fireEvent.click(within(stagePicker).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(stagePicker).not.toBeVisible())
  expect(within(card).getByTestId('shot-image-gen')).toBeInTheDocument()
  expect(textSwitch).not.toBeChecked()
  fireEvent.click(textSwitch)

  expect(within(card).getByTestId('shot-body-container')).toBeVisible()
  expect(within(card).getByRole('button', { name: '更多' })).toBeVisible()
})

test('storyboard inpaint uses the shot model and its reference limit', async () => {
  const { session, entityStore } = makeWorld()
  const shot = session.getShotsByScene('scene_001' as SceneId)[0]!
  session.upsertShot({
    ...shot,
    assetId: 'asset_source',
    modelSelection: { provider: 'alternate', model: 'detail' },
  })
  const api = fakeImageModelApi()
  renderView(session, entityStore, api, undefined, (
    <StoryboardCanvasView
      episodeId={shot.episodeId}
      sceneId={shot.sceneId}
      focusShotId={shot.id}
      onSceneChange={() => {}}
    />
  ))

  const card = await screen.findByTestId(`canvas-card-${shot.id}`)
  fireEvent.click(await within(card).findByRole('button', { name: '局部重绘' }))
  const dialog = await screen.findByRole('dialog', { name: '局部重绘' })
  expect(within(dialog).queryByLabelText('添加参考图')).not.toBeInTheDocument()
  fireEvent.change(within(dialog).getByRole('textbox', { name: '局部重绘提示词' }), {
    target: { value: '加一盏灯' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '应用局部重绘' }))
  await waitFor(() => expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
    provider: 'alternate',
    model: 'detail',
    mode: 'edit',
    referenceAssetIds: ['asset_source'],
    refId: shot.id,
  }))
})

test('分镜高级生成选择并排序参考图后提交模型、提示词和画幅', async () => {
  const { session, entityStore } = makeWorld({ aspectRatio: '9:16', variables: [], flows: [] })
  const shot = session.getShotsByScene('scene_001' as SceneId)[0]!
  session.upsertShot({ ...shot, assetId: 'asset_source' })
  session.upsertShot({ ...shot, id: createId('shot') as Shot['id'], order: 1, description: '码头近景', assetId: 'asset_neighbor' })
  const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], true)
  const upload = vi.fn(async () => ({ assetId: 'asset_upload' }))
  renderView(session, entityStore, { ...api, upload }, undefined, (
    <StoryboardCanvasView episodeId={shot.episodeId} sceneId={shot.sceneId} focusShotId={shot.id} />
  ))

  const card = await screen.findByTestId(`canvas-card-${shot.id}`)
  expect(within(card).queryByRole('button', { name: '高级生成' })).not.toBeInTheDocument()
  fireEvent.click(await within(card).findByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '高级生成' }))
  const dialog = await screen.findByRole('dialog', { name: '高级生成' })
  await waitFor(() => expect(within(dialog).getAllByLabelText('参考图').some((element) => element.textContent?.endsWith('/3'))).toBe(true))
  fireEvent.change(within(dialog).getByRole('textbox', { name: '描述' }), { target: { value: '黄昏的码头' } })
  fireEvent.click(within(dialog).getByRole('button', { name: '添加参考图' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '选择资源' }))
  const picker = await screen.findByRole('dialog', { name: '添加参考图' })
  fireEvent.click(within(picker).getByRole('button', { name: /^镜头.*2/ }))
  fireEvent.click(within(picker).getByRole('button', { name: '添加 2 张' }))
  fireEvent.click(within(dialog).getByRole('button', { name: /镜头.*2/, pressed: false }))
  fireEvent.click(within(dialog).getByRole('button', { name: '参考图前移' }))
  fireEvent.click(within(dialog).getByRole('button', { name: '生成' }))
  await waitFor(() => expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
    prompt: '黄昏的码头', mode: 'image_to_image', referenceAssetIds: ['asset_neighbor', 'asset_source'],
    size: { width: 1080, height: 1920 }, refId: shot.id,
    binding: { entity: 'shot', entityId: shot.id, sceneId: shot.sceneId },
  }))
  expect(upload).not.toHaveBeenCalled()
})

test('storyboard inpaint submits a nearby project image after the original without uploading it', async () => {
  const { session, entityStore } = makeWorld()
  const shot = session.getShotsByScene('scene_001' as SceneId)[0]!
  session.upsertShot({ ...shot, assetId: 'asset_source' })
  session.upsertShot({
    ...shot, id: createId('shot') as Shot['id'], order: 1,
    description: '码头近景', assetId: 'asset_neighbor',
  })
  const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], true)
  const upload = vi.fn(async () => ({ assetId: 'asset_upload' }))
  renderView(session, entityStore, { ...api, upload }, undefined, (
    <StoryboardCanvasView episodeId={shot.episodeId} sceneId={shot.sceneId} focusShotId={shot.id} onSceneChange={() => {}} />
  ))

  const card = await screen.findByTestId(`canvas-card-${shot.id}`)
  fireEvent.click(await within(card).findByRole('button', { name: '局部重绘' }))
  fireEvent.change(screen.getByRole('textbox', { name: '局部重绘提示词' }), { target: { value: '跟随邻镜用光' } })
  fireEvent.click(screen.getByRole('button', { name: '添加参考图' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '选择资源' }))
  const picker = await screen.findByRole('dialog', { name: '添加参考图' })
  fireEvent.click(within(picker).getByRole('button', { name: /^镜头.*2/ }))
  fireEvent.click(within(picker).getByRole('button', { name: '添加 1 张' }))
  expect(screen.getByRole('textbox', { name: '局部重绘提示词' })).toHaveValue('跟随邻镜用光')
  fireEvent.click(screen.getByRole('button', { name: '应用局部重绘' }))
  await waitFor(() => expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
    prompt: '跟随邻镜用光', referenceAssetIds: ['asset_source', 'asset_neighbor'],
  }))
  expect(upload).not.toHaveBeenCalled()
})

const addRoll = (
  session: DramaSession,
  over: Partial<ProductionRoll> & Pick<ProductionRoll, 'sceneId'>,
) => {
  const roll: ProductionRoll = {
    id: createId('proll') as ProductionRoll['id'],
    episodeId: 'episode_001' as ProductionRoll['episodeId'],
    order: 0,
    createdAt: 1,
    ...over,
  }
  session.upsertProductionRoll(roll)
  return roll
}

const upsertProductionShot = (
  session: DramaSession,
  over: Partial<ProductionShot> = {},
) => {
  const shot: ProductionShot = {
    id: createId('pshot') as ProductionShot['id'],
    episodeId: 'episode_001' as ProductionShot['episodeId'],
    sceneId: 'scene_001' as ProductionShot['sceneId'],
    order: 0,
    text: '林萧把灯放在柜台上',
    createdAt: 1,
    ...over,
  }
  session.upsertProductionShot(shot)
  return shot
}

async function showRollToolbar(roll: ProductionRoll) {
  const node = await screen.findByTestId(`flow-roll-node-${roll.id}`)
  fireEvent.mouseEnter(node)
  return screen.getByTestId(`flow-roll-node-${roll.id}-toolbar`)
}

describe('ProductionView 场次导航与泳道', () => {
  test('切换同一场次的卷并重新打开时恢复各自的画布视口', async () => {
    const { session, entityStore } = makeWorld()
    const firstRoll = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const secondRoll = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    const firstViewport = { x: -245, y: 72, zoom: 0.76 }
    const secondViewport = { x: 120, y: -36, zoom: 1.2 }
    const moveViewport = (viewport: Viewport) => xyflowMocks.viewportChangeHandler.mock.lastCall?.[0]?.(viewport)
    const selectRoll = (rollId: string) => fireEvent.click(screen.getByTestId(`roll-select-${rollId}`))
    const { unmount } = renderView(session, entityStore)

    expect(await screen.findByTestId('react-flow')).toHaveAttribute('data-initial-fit-view', 'true')
    moveViewport(firstViewport)
    selectRoll(secondRoll.id)
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-viewport', '')
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-fit-view', 'true')
    moveViewport(secondViewport)
    selectRoll(firstRoll.id)
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-viewport', JSON.stringify(firstViewport))
    selectRoll(secondRoll.id)
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-viewport', JSON.stringify(secondViewport))

    unmount()
    renderView(session, entityStore)
    expect(await screen.findByTestId('react-flow')).toHaveAttribute('data-initial-viewport', JSON.stringify(firstViewport))
    selectRoll(secondRoll.id)
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-viewport', JSON.stringify(secondViewport))
  })

  test('切换场次和重新加载时恢复各自的画布缩放与平移', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, { sceneId: 'scene_001' as SceneId })
    addRoll(session, { sceneId: 'scene_002' as SceneId })

    const firstViewport = { x: -245, y: 72, zoom: 0.76 }
    const secondViewport = { x: 120, y: -36, zoom: 1.2 }
    const selectScene = (scene: string) => fireEvent.click(screen.getByTestId(`scene-rail-item-${scene}`))
    const moveViewport = (viewport: Viewport) => xyflowMocks.viewportChangeHandler.mock.lastCall?.[0]?.(viewport)
    const { unmount } = renderView(session, entityStore)
    const canvas = await screen.findByTestId('react-flow')
    expect(canvas).toHaveAttribute('data-initial-fit-view', 'true')
    moveViewport(firstViewport)

    selectScene('scene_002')
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-viewport', '')
    moveViewport(secondViewport)

    selectScene('scene_001')
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-initial-viewport', JSON.stringify(firstViewport))
    selectScene('scene_002')
    unmount()
    renderView(session, entityStore)

    const reloadedCanvas = await screen.findByTestId('react-flow')
    expect(reloadedCanvas).toHaveAttribute('data-initial-viewport', JSON.stringify(secondViewport))
    expect(reloadedCanvas).toHaveAttribute('data-initial-fit-view', 'false')
  })

  test('卷没有视口记录时沿用旧的场次视口', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, { sceneId: 'scene_001' as SceneId })
    const viewport = { x: -80, y: 100, zoom: 0.8 }
    localStorage.setItem('dreamloom:production-viewport:["drama_test","episode_001","scene_001"]', JSON.stringify(viewport))

    renderView(session, entityStore)
    expect(await screen.findByTestId('react-flow')).toHaveAttribute('data-initial-viewport', JSON.stringify(viewport))
  })

  test('面板不重复显示导航标题与计数', async () => {
    const { session, entityStore } = makeWorld()
    renderView(session, entityStore)

    const view = await screen.findByTestId('production-view')
    expect(within(view).queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  })

  test('剧集选择与场次导航合并在同一面板,并移除影片统计入口', async () => {
    const { session, entityStore } = makeWorld()
    renderView(session, entityStore)

    const panel = await screen.findByTestId('production-navigation-panel')
    expect(within(panel).getByRole('combobox', { name: '选择剧集' })).toBeInTheDocument()
    expect(within(panel).getByTestId('scene-rail')).toBeInTheDocument()
    expect(within(panel).getByTestId('production-show-omitted')).toBeInTheDocument()
    const episode = within(panel).getByRole('combobox', { name: '选择剧集' })
    const omitted = within(panel).getByTestId('production-show-omitted')
    const rail = within(panel).getByTestId('scene-rail')
    expect(episode.compareDocumentPosition(omitted) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(omitted.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(screen.queryByTestId('production-stats')).not.toBeInTheDocument()
  })

  test('导航列出所有场次,默认打开第一场并回写路由', async () => {
    const { session, entityStore } = makeWorld()
    renderView(session, entityStore)

    const rail = await screen.findByTestId('scene-rail')
    expect(within(rail).getByText(SCENE_HEADINGS[0]!)).toBeInTheDocument()
    expect(within(rail).getByText(SCENE_HEADINGS[1]!)).toBeInTheDocument()
    expect(within(rail).getByText(SCENE_HEADINGS[2]!)).toBeInTheDocument()
    expect(within(rail).getByTestId('scene-rail-item-scene_001')).toHaveAttribute(
      'aria-current',
      'true',
    )
    await waitFor(() => expect(location.hash).toBe('#/dramas/drama_test/production/episode_001/scene_001'))
  })

  test('场次 tab 只显示序号与场名,不显示分镜数或就绪/成片状态图标', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const sceneWithShot = await screen.findByTestId('scene-rail-item-scene_001')
    expect(sceneWithShot).not.toHaveTextContent('1镜')
    // scene_002 无制片分镜,旧逻辑会在 tab 上显示 ⚠;状态图标移除后 tab 内
    // 不应再有任何图标(就绪清单仍在开拍节点里展示)。
    const item = screen.getByTestId('scene-rail-item-scene_002')
    expect(item.querySelectorAll('svg')).toHaveLength(0)
  })

  test('点击导航切换场次,flow 只渲染当前场次的节点', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    addRoll(session, { sceneId: 'scene_002' as SceneId })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('scene-rail-item-scene_002'))
    await waitFor(() => expect(location.hash).toBe('#/dramas/drama_test/production/episode_001/scene_002'))
    // scene_002 有空卷(无制片分镜、无出场角色);有地点(茶馆后门)。
    expect(await screen.findByTestId('flow-set-set_002')).toBeInTheDocument()
    expect(screen.queryByTestId(/rf-node-shot:/)).not.toBeInTheDocument()
    expect(screen.queryByTestId(/rf-node-roll:/)).not.toBeInTheDocument()
  })

  test('重新进入制片时打开上次浏览的场次和胶片', async () => {
    const { session, entityStore } = makeWorld()
    const sceneId = 'scene_002' as SceneId
    addRoll(session, { sceneId })
    const lastRoll = addRoll(session, { sceneId, order: 1 })
    let saved: ProductionPosition | null = null
    const fetchPosition: typeof fetch = async (url, init) => {
      expect(url).toBe('/api/dramas/drama_test/production-position')
      if (init?.method === 'PUT') {
        saved = JSON.parse(String(init.body)) as ProductionPosition
        return new Response(null, { status: 204 })
      }
      return json({ position: saved })
    }
    const openProduction = () => renderView(
      session,
      entityStore,
      undefined,
      createProductionPositionStore('/api', 'drama_test', fetchPosition),
    )
    const firstView = openProduction()

    fireEvent.click(await screen.findByTestId('scene-rail-item-scene_002'))
    fireEvent.click(await screen.findByTestId(`roll-select-${lastRoll.id}`))
    expect(await screen.findByTestId(`flow-roll-node-${lastRoll.id}`)).toBeInTheDocument()
    await waitFor(() => expect(saved).toEqual({ episodeId: 'episode_001', sceneId, rollId: lastRoll.id }))
    firstView.unmount()

    location.hash = '#/dramas/drama_test/production'
    openProduction()

    expect(await screen.findByTestId(`flow-roll-node-${lastRoll.id}`)).toBeInTheDocument()
    expect(screen.getByTestId('scene-rail-item-scene_002')).toHaveAttribute('aria-current', 'true')
    expect(location.hash).toBe('#/dramas/drama_test/production/episode_001/scene_002')
  })

  test('场次直达链接优先于上次浏览的位置', async () => {
    const { session, entityStore } = makeWorld()
    const linkedRoll = addRoll(session, { sceneId: 'scene_003' as SceneId })
    const savedRoll = addRoll(session, { sceneId: 'scene_002' as SceneId })
    location.hash = '#/dramas/drama_test/production/episode_001/scene_003'
    renderView(session, entityStore, undefined, {
      load: async () => ({ episodeId: 'episode_001', sceneId: 'scene_002', rollId: savedRoll.id }),
      save: () => {},
    })

    expect(await screen.findByTestId(`flow-roll-node-${linkedRoll.id}`)).toBeInTheDocument()
    expect(screen.getByTestId('scene-rail-item-scene_003')).toHaveAttribute('aria-current', 'true')
  })

  test('上次浏览的胶片已失效时回到该场的第一卷', async () => {
    const { session, entityStore } = makeWorld()
    const episodeId = createEpisode(session, { title: '第二集' })
    const sceneId = session.getEpisodeProjection(entityStore, episodeId)!.scenes[0]!.sceneId
    const firstRoll = addRoll(session, { episodeId, sceneId })
    renderView(session, entityStore, undefined, {
      load: async () => ({ episodeId, sceneId, rollId: 'deleted-roll' }),
      save: () => {},
    })

    expect(await screen.findByTestId(`flow-roll-node-${firstRoll.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`scene-rail-item-${sceneId}`)).toHaveAttribute('aria-current', 'true')
    expect(location.hash).toBe(`#/dramas/drama_test/production/${episodeId}/${sceneId}`)
  })

  test('胶片按累计时长排列，编号和名称叠在画面上，空卷不占时间', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1, name: '渡轮靠岸' })
    const empty = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 2 })
    upsertProductionShot(session, { rollId: rollA.id, durationMs: 1000 })
    upsertProductionShot(session, { rollId: rollB.id, durationMs: 12000 })
    renderView(session, entityStore)

    const strip = await screen.findByTestId('roll-strip')
    const frames = within(strip).getByTestId('roll-strip-frames')
    expect(within(frames).getByTestId(`roll-card-${rollA.id}`)).toHaveAttribute('data-end-ms', '1000')
    expect(within(frames).getByTestId(`roll-card-${rollA.id}`)).toHaveStyle({ width: '124px' })
    expect(within(frames).getByTestId(`roll-card-${rollB.id}`)).toHaveAttribute('data-start-ms', '1000')
    expect(within(frames).getByTestId(`roll-card-${rollB.id}`)).toHaveAttribute('data-end-ms', '13000')
    expect(within(frames).getByTestId(`roll-card-${rollB.id}`)).toHaveStyle({ width: '1488px' })
    expect(within(frames).queryByTestId(`roll-card-${empty.id}`)).not.toBeInTheDocument()
    expect(within(strip).getByTestId(`roll-card-${empty.id}`)).toBeVisible()
    const label = within(frames).getByTestId(`roll-label-${rollB.id}`)
    expect(label).toHaveTextContent('#02')
    expect(label).toHaveTextContent('渡轮靠岸')
    expect(within(frames).getByTestId(`roll-select-${rollB.id}`)).not.toHaveTextContent(/12s|Σ/)
    expect(within(strip).getByTestId('production-add-roll')).toBeInTheDocument()
    expect(strip.querySelector('.roll-timeline-status')).not.toBeInTheDocument()
  })

  test('直接拖动胶片画面时在目标卡缝提示插入，松手后换序', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001', order: 0, name: '雨夜入场' })
    const rollB = addRoll(session, { sceneId: 'scene_001', order: 1, name: '檐下等待' })
    const rollC = addRoll(session, { sceneId: 'scene_001', order: 2, name: '渡轮靠岸' })
    upsertProductionShot(session, { rollId: rollA.id, durationMs: 3000 })
    upsertProductionShot(session, { rollId: rollB.id, durationMs: 5000 })
    upsertProductionShot(session, { rollId: rollC.id, durationMs: 10000 })
    const job = sceneJob({ assetIds: ['video_drag'] })
    job.request.rollId = rollC.id
    const api = fakeApi(() => [job])
    const frameIds = ['frame_start', 'frame_middle', 'frame_end']
    renderView(session, entityStore, {
      fetchFn: (url, init) => String(url).includes('/video-gen/preview-frames/video_drag?')
        ? Promise.resolve(json({ frameAssetIds: frameIds }))
        : api.fetchFn(url, init),
    })

    const source = await screen.findByTestId(`roll-select-${rollC.id}`)
    await screen.findByTestId(`roll-filmstrip-${rollC.id}`)
    const cards = [rollA, rollB, rollC].map((roll) => screen.getByTestId(`roll-card-${roll.id}`))
    expect(within(cards[2]!).getAllByRole('button')).toEqual([source])
    const widths = [124, 207, 413]
    let left = 50
    for (const [index, card] of cards.entries()) {
      const width = widths[index]!
      const half = width / 2
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 75, width, 122))
      vi.spyOn(card.querySelector('.roll-timeline-drop-before')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(left, 75, half, 122))
      vi.spyOn(card.querySelector('.roll-timeline-drop-after')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(left + half, 75, half, 122))
      left += width
    }
    class MousePointerEvent extends MouseEvent {
      readonly isPrimary = true
    }
    const originalPointerEvent = window.PointerEvent
    window.PointerEvent = MousePointerEvent as typeof PointerEvent
    try {
      fireEvent.pointerDown(source, { clientX: 420, clientY: 125, button: 0, buttons: 1 })
      fireEvent.pointerMove(document, { clientX: 405, clientY: 125, buttons: 1 })
      fireEvent.pointerMove(document, { clientX: 190, clientY: 125, buttons: 1 })
      expect(await screen.findByTestId('roll-timeline-insertion')).toHaveClass('roll-timeline-insertion-before')
      expect(cards[1]).toContainElement(screen.getByTestId('roll-timeline-insertion'))
      const preview = screen.getByTestId('roll-timeline-drag-preview')
      expect(preview).toHaveTextContent('#03渡轮靠岸')
      expect(Array.from(preview.querySelectorAll('img'), (image) => image.getAttribute('src')))
        .toEqual(frameIds.map((id) => `/api/assets/${id}`))
      expect(session.getProductionRollsByScene(rollA.sceneId).map(({ id }) => id))
        .toEqual([rollA.id, rollB.id, rollC.id])
      await act(async () => {
        fireEvent.pointerUp(document, { clientX: 190, clientY: 125, button: 0 })
        await new Promise((resolve) => setTimeout(resolve, 50))
      })
      expect(session.getProductionRollsByScene(rollA.sceneId).map(({ id }) => id))
        .toEqual([rollA.id, rollC.id, rollB.id])
      expect(cards[2]).toHaveAttribute('data-start-ms', '3000')
      expect(screen.queryByTestId('roll-timeline-insertion')).not.toBeInTheDocument()
    } finally {
      window.PointerEvent = originalPointerEvent
    }
  })

  test('胶片卡片可用方向键换序，重算时间边界，并保留当前选择', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0, name: '雨夜入场' })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    upsertProductionShot(session, { rollId: rollA.id, durationMs: 5000 })
    upsertProductionShot(session, { rollId: rollB.id, durationMs: 3000 })
    renderView(session, entityStore)

    const card = await screen.findByTestId(`roll-select-${rollA.id}`)
    expect(card).toHaveAttribute('aria-keyshortcuts', 'Shift+F10 ArrowLeft ArrowRight')
    fireEvent.keyDown(card, { key: 'ArrowRight' })
    expect(session.getProductionRollsByScene(rollA.sceneId).map((roll) => roll.id))
      .toEqual([rollB.id, rollA.id])
    expect(screen.getByTestId(`roll-card-${rollA.id}`)).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId(`roll-card-${rollA.id}`)).toHaveAttribute('data-start-ms', '3000')
    expect(screen.getByTestId(`roll-label-${rollA.id}`)).toHaveTextContent('#02')
    expect(screen.getByTestId('roll-timeline-time')).toHaveTextContent('00:03.0')
    expect(screen.getByText('雨夜入场已移到第 2 卷')).toHaveAttribute('role', 'status')

    const nodePositions = { roll: { x: 420, y: 80 } }
    act(() => session.upsertProductionRoll({ ...session.getProductionRoll(rollA.id)!, nodePositions }))
    fireEvent.click(screen.getByTestId('scene-rail-item-scene_002'))
    await screen.findByTestId('production-no-roll')
    fireEvent.click(screen.getByTestId('scene-rail-item-scene_001'))
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(session.getProductionRollsByScene(rollA.sceneId).map((roll) => roll.id))
      .toEqual([rollA.id, rollB.id])
    expect(session.getProductionRoll(rollA.id)?.nodePositions).toEqual(nodePositions)
    fireEvent.click(screen.getByRole('button', { name: '重做' }))
    expect(session.getProductionRollsByScene(rollA.sceneId).map((roll) => roll.id))
      .toEqual([rollB.id, rollA.id])
  })

  test('胶片优先使用最新成功成片的实际截图，旧任务回退到视频帧', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000 })
    const request = { ...sceneJob({}).request!, rollId: roll.id }
    renderView(session, entityStore, fakeApi(() => [
      sceneJob({ id: 'old', request, createdAt: 10, lastFrameAssetId: 'frame_old' }),
      sceneJob({
        id: 'new', request, createdAt: 20, assetIds: ['video_new'], lastFrameAssetId: 'frame_new',
      }),
      sceneJob({ id: 'failed', request, createdAt: 30, status: 'failed', assetIds: null }),
    ]))

    const still = await screen.findByTestId(`roll-still-${roll.id}`)
    expect(still).toHaveAttribute('src', '/api/assets/frame_new')
    fireEvent.error(still)
    expect(screen.getByTestId(`roll-video-frame-${roll.id}`)).toHaveAttribute(
      'src', '/api/assets/video_new#t=0.1',
    )
  })

  test('显示已省略场次时，卡片可以读取最近任务列表外的成片截图', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_002' })
    upsertProductionShot(session, { sceneId: roll.sceneId, rollId: roll.id, durationMs: 5000 })
    setSceneOmitted(session, { sceneId: roll.sceneId, omitted: true })
    const api = fakeApi(() => [])
    renderView(session, entityStore, {
      fetchFn: (url, init) => String(url).endsWith('/video-gen/roll-previews')
        ? Promise.resolve(json({ previews: [{
            rollId: roll.id, jobId: 'vjob_archived', videoAssetId: 'video_archived', lastFrameAssetId: 'frame_archived', createdAt: 10,
          }] }))
        : api.fetchFn(url, init),
    })

    fireEvent.click(await screen.findByTestId('production-show-omitted'))
    fireEvent.click(await screen.findByTestId('scene-rail-item-scene_002'))
    expect(await screen.findByTestId(`roll-still-${roll.id}`)).toHaveAttribute('src', '/api/assets/frame_archived')
  })

  test.each([
    [5000, 1],
    [8000, 2],
    [16667, 4],
    [30000, 6],
  ])('胶片宽度随 %i 毫秒时长显示 %i 张静态成片截图', async (durationMs, count) => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001', name: '雨夜入场' })
    upsertProductionShot(session, { rollId: roll.id, durationMs })
    const job = sceneJob({ assetIds: ['video_samples'] })
    job.request.rollId = roll.id
    const api = fakeApi(() => [job])
    const frameIds = Array.from({ length: count }, (_, index) => `sample_${index}`)
    renderView(session, entityStore, {
      fetchFn: (url, init) => String(url).includes('/video-gen/preview-frames/video_samples?')
        ? Promise.resolve(json({ frameAssetIds: Array.from(
            { length: Number(new URL(String(url), 'http://localhost').searchParams.get('count')) },
            (_, index) => `sample_${index}`,
          ) }))
        : api.fetchFn(url, init),
    })

    const strip = await screen.findByTestId(`roll-filmstrip-${roll.id}`)
    expect(Array.from(strip.querySelectorAll('img'), (image) => image.getAttribute('src')))
      .toEqual(frameIds.map((id) => `/api/assets/${id}`))
    expect(screen.getByTestId(`roll-label-${roll.id}`)).toHaveTextContent('#01雨夜入场')
    expect(screen.getByTestId(`roll-card-${roll.id}`)).toHaveAttribute('data-end-ms', String(durationMs))
  })

  test('胶片右键菜单仅提供胶片删除，即使卡片已有成片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001', videoSelectedAssetId: 'video_current' })
    const request = { ...sceneJob({}).request, rollId: roll.id }
    const current = sceneJob({ id: 'current', request, assetIds: ['video_current'], lastFrameAssetId: 'still_current', createdAt: 20 })
    renderView(session, entityStore, fakeApi(() => [current]))

    expect(await screen.findByTestId(`roll-still-${roll.id}`)).toHaveAttribute('src', '/api/assets/still_current')
    fireEvent.contextMenu(screen.getByTestId(`roll-card-${roll.id}`))
    const menu = within(await screen.findByRole('menu'))
    const deleteItem = menu.getByTestId(`roll-delete-${roll.id}`)
    expect(menu.getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(deleteItem).toHaveClass('hover:text-destructive', 'focus-visible:text-destructive')
    expect(menu.queryAllByRole('separator')).toHaveLength(0)
    expect(screen.queryByTestId(`roll-delete-video-${roll.id}`)).not.toBeInTheDocument()
  })

  test('胶片轴滑轨缩放同步调整胶片与刻度，保留播放位置及胶片顺序', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001', order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001', order: 1 })
    const untimed = addRoll(session, { sceneId: 'scene_001', order: 2 })
    upsertProductionShot(session, { rollId: rollA.id, durationMs: 5000 })
    upsertProductionShot(session, { rollId: rollB.id, durationMs: 8000 })
    renderView(session, entityStore)

    const cardA = await screen.findByTestId(`roll-card-${rollA.id}`)
    const cardB = screen.getByTestId(`roll-card-${rollB.id}`)
    const untimedCard = screen.getByTestId(`roll-card-${untimed.id}`)
    const initialWidth = Number.parseFloat(cardA.style.width)
    const initialUntimedWidth = Number.parseFloat(untimedCard.style.width)
    const strip = within(screen.getByTestId('roll-strip'))
    const ruler = strip.getByRole('slider', { name: '场内时间位置' })
    const scroller = ruler.parentElement!.parentElement!
    const playhead = strip.getByTestId('roll-playhead-handle').parentElement!
    const zoomSlider = strip.getByRole('slider', { name: '胶片轴缩放' })
    Object.defineProperty(scroller, 'clientWidth', { value: 240 })
    vi.spyOn(ruler, 'getBoundingClientRect').mockImplementation(() => new DOMRect(-scroller.scrollLeft))
    const scrubAt = (offset: number) => fireEvent.click(ruler, { clientX: offset - scroller.scrollLeft })

    scrubAt(initialWidth * 0.4)
    expect(ruler).toHaveAttribute('aria-valuenow', '2000')
    const initialPlayhead = Number.parseFloat(playhead.style.left)
    const initialClock = strip.getByTestId('roll-timeline-time').textContent

    fireEvent.change(zoomSlider, { target: { value: '137' } })
    expect(zoomSlider).toHaveAttribute('aria-valuetext', '137%')
    expect(Number.parseFloat(cardA.style.width)).toBeCloseTo(initialWidth * 1.37)
    expect(Number.parseFloat(untimedCard.style.width)).toBeCloseTo(initialUntimedWidth * 1.37)
    expect(Number.parseFloat(playhead.style.left) - scroller.scrollLeft).toBeCloseTo(initialPlayhead)
    expect(strip.getByTestId('roll-timeline-time').textContent).toBe(initialClock)
    expect(cardB).toHaveAttribute('data-start-ms', '5000')
    expect(cardB).toHaveAttribute('data-end-ms', '13000')
    expect(session.getProductionRollsByScene(rollA.sceneId).map(({ id }) => id))
      .toEqual([rollA.id, rollB.id, untimed.id])
    expect(strip.getByRole('button', { name: '撤销' })).toBeDisabled()

    scrubAt(Number.parseFloat(cardA.style.width) * 0.6)
    expect(ruler).toHaveAttribute('aria-valuenow', '3000')
    fireEvent.change(zoomSlider, { target: { value: '73' } })
    expect(Number.parseFloat(cardA.style.width)).toBeCloseTo(initialWidth * 0.73)
    fireEvent.click(strip.getByRole('button', { name: /缩放到 100%/ }))
    expect(zoomSlider).toHaveValue('100')
    expect(Number.parseFloat(cardA.style.width)).toBeCloseTo(initialWidth)
    expect(ruler).toHaveAttribute('aria-valuenow', '3000')
  })

  test('拖动顶部指针定位，播放从定位处推进，暂停时保留时间', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000 })
    renderView(session, entityStore)

    const handle = await screen.findByTestId('roll-playhead-handle')
    const ruler = screen.getByRole('slider', { name: '场内时间位置' })
    vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 0, 360, 32))
    fireEvent.pointerDown(handle, { clientX: 20, pointerId: 1, button: 0 })
    fireEvent.pointerMove(handle, { clientX: 56, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientX: 56, pointerId: 1 })
    expect(ruler).toHaveAttribute('aria-valuenow', '1000')

    const play = screen.getByTestId('roll-timeline-play')
    fireEvent.click(play)
    await waitFor(() => expect(Number(ruler.getAttribute('aria-valuenow'))).toBeGreaterThan(1000))
    fireEvent.click(play)
    const pausedTime = ruler.getAttribute('aria-valuenow')
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(ruler).toHaveAttribute('aria-valuenow', pausedTime)
  })

  test('播放预览窗口可拖动并可调整大小', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000 })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('roll-timeline-play'))
    const player = await screen.findByTestId('roll-timeline-player')
    const initialLeft = Number.parseFloat(player.style.left)
    const initialTop = Number.parseFloat(player.style.top)
    const initialWidth = Number.parseFloat(player.style.width)
    const initialHeight = Number.parseFloat(player.style.height)

    const move = screen.getByTestId('roll-player-drag-handle')
    fireEvent.pointerDown(move, { clientX: 300, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerMove(move, { clientX: 340, clientY: 218, pointerId: 1 })
    fireEvent.pointerUp(move, { clientX: 340, clientY: 218, pointerId: 1 })
    expect(Number.parseFloat(player.style.left)).toBe(initialLeft + 40)
    expect(Number.parseFloat(player.style.top)).toBe(initialTop + 18)

    const resize = screen.getByTestId('roll-player-resize')
    fireEvent.pointerDown(resize, { clientX: 600, clientY: 400, pointerId: 2, button: 0 })
    fireEvent.pointerMove(resize, { clientX: 660, clientY: 430, pointerId: 2 })
    fireEvent.pointerUp(resize, { clientX: 660, clientY: 430, pointerId: 2 })
    expect(Number.parseFloat(player.style.width)).toBe(initialWidth + 60)
    expect(Number.parseFloat(player.style.height)).toBe(initialHeight + 30)
  })

  test('旧场次成片和未绑定的既有分镜在换序后仍归属于原胶片', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001', order: 0, createdAt: 1 })
    const rollB = addRoll(session, { sceneId: 'scene_001', order: 1, createdAt: 2 })
    upsertProductionShot(session, { durationMs: 5000 })
    upsertProductionShot(session, { rollId: rollB.id, durationMs: 3000 })
    renderView(session, entityStore, fakeApi(() => [sceneJob({ lastFrameAssetId: 'legacy_frame' })]))

    expect(await screen.findByTestId(`roll-still-${rollA.id}`)).toHaveAttribute('src', '/api/assets/legacy_frame')
    fireEvent.keyDown(screen.getByTestId(`roll-select-${rollA.id}`), { key: 'ArrowRight' })

    expect(screen.getByTestId(`roll-card-${rollA.id}`)).toHaveAttribute('data-start-ms', '3000')
    expect(screen.getByTestId(`roll-card-${rollA.id}`)).toHaveAttribute('data-end-ms', '8000')
    expect(screen.getByTestId(`roll-still-${rollA.id}`)).toHaveAttribute('src', '/api/assets/legacy_frame')
    expect(screen.queryByTestId(`roll-still-${rollB.id}`)).not.toBeInTheDocument()
  })

  test('胶片卡条选中卷,画布只画该卷的分镜与开拍节点', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    const shotA = upsertProductionShot(session, { rollId: rollA.id, durationMs: 5000, text: 'A 卷分镜' })
    const shotB = upsertProductionShot(session, { rollId: rollB.id, durationMs: 3000, text: 'B 卷分镜' })
    renderView(session, entityStore)

    const strip = await screen.findByTestId('roll-strip')
    expect(within(strip).getByTestId(`roll-select-${rollA.id}`)).toHaveTextContent('胶片 1')
    expect(within(strip).getByTestId(`roll-select-${rollB.id}`)).toHaveTextContent('胶片 2')
    expect(within(strip).getByTestId('production-add-roll')).toBeInTheDocument()

    // 默认选中第一卷:画布只有 A 卷的分镜;胶片不在画布上(无 roll 节点)。
    expect(await screen.findByTestId(`flow-shot-${shotA.id}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`flow-shot-${shotB.id}`)).not.toBeInTheDocument()
    expect(screen.queryByTestId(/rf-node-roll:/)).not.toBeInTheDocument()

    // 点击画格任意非控件区域也应选中第二卷 → 画布换成 B 卷分镜;
    // 开拍节点数据跟随(testid 仍按卷)。
    fireEvent.click(screen.getByTestId(`roll-card-${rollB.id}`))
    expect(await screen.findByTestId(`flow-shot-${shotB.id}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`flow-shot-${shotA.id}`)).not.toBeInTheDocument()
    expect(screen.getByTestId(`flow-shoot-${rollB.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`roll-card-${rollB.id}`)).toHaveAttribute('aria-current', 'true')
  })

  test('不同胶片独立保存节点布局,并继承旧场级坐标', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    upsertProductionShot(session, { rollId: rollA.id })
    upsertProductionShot(session, { rollId: rollB.id })
    session.patchSceneProduction('scene_001' as SceneId, {
      nodePositions: { roll: { x: 120, y: 20 }, shoot: { x: 900, y: 60 } },
    })
    renderView(session, entityStore)

    // 旧数据没有卷级坐标时,每卷先沿用场级布局,避免升级后节点跳位。
    expect(await screen.findByTestId('rf-node-roll')).toHaveAttribute('data-x', '120')
    expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-y', '20')
    expect(screen.getByTestId('rf-node-shoot')).toHaveAttribute('data-x', '900')

    // 拖动 A 卷只写 A 卷;B 卷与旧场级基线都不被改动。
    fireEvent.click(screen.getByTestId('rf-drag-stop-roll'))
    await waitFor(() => expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-x', '460'))
    expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-y', '140')
    expect(session.getProductionRoll(rollA.id)?.nodePositions).toEqual({
      roll: { x: 460, y: 140 },
    })
    expect(session.getProductionRoll(rollB.id)?.nodePositions).toBeUndefined()
    expect(session.getSceneProduction('scene_001' as SceneId).nodePositions).toEqual({
      roll: { x: 120, y: 20 },
      shoot: { x: 900, y: 60 },
    })

    fireEvent.click(screen.getByTestId(`roll-card-${rollB.id}`))
    await waitFor(() => expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-x', '120'))
    expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-y', '20')

    fireEvent.click(screen.getByTestId(`roll-card-${rollA.id}`))
    await waitFor(() => expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-x', '460'))
    expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-y', '140')
  })

  test('画布连线统一为 3px 实线、统一 0.45 弱化且不带箭头', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      stageNodes: [{ id: 'studio', name: '预演', createdAt: 1 }],
      imageNodes: [{
        id: 'pimage_studio' as ProductionImageNode['id'],
        prompt: '',
        imageAssetId: 'asset_studio',
        sourceStageId: 'studio',
        createdAt: 2,
        updatedAt: 2,
      }],
    })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const canvas = await screen.findByTestId('react-flow')
    const edges = within(canvas).getAllByTestId(/^rf-edge-/)
    expect(edges.length).toBeGreaterThan(1)
    expect(within(canvas).getByTestId('rf-edge-stage:studio->image:pimage_studio')).toBeInTheDocument()
    for (const edge of edges) {
      expect(edge).toHaveAttribute('data-stroke-width', '3')
      expect(edge).toHaveAttribute('data-opacity', '0.45')
      expect(edge).toHaveAttribute('data-type', 'default')
      expect(edge).not.toHaveAttribute('data-stroke-dasharray')
      expect(edge).not.toHaveAttribute('data-marker-start')
      expect(edge).not.toHaveAttribute('data-marker-end')
    }
  })

  test('分镜节点标题行展示胶片名称，添加入口位于节点底部', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const shot = upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const node = await screen.findByTestId(`flow-roll-node-${roll.id}`)
    fireEvent.mouseEnter(node)
    const header = within(node).getByTestId(`flow-roll-node-${roll.id}-title-row`)
    expect(within(header).getByText('镜头')).toBeInTheDocument()
    expect(within(header).getByText('胶片 1')).toBeInTheDocument()
    const toolbar = within(node).getByTestId(`flow-roll-node-${roll.id}-toolbar`)
    expect(within(toolbar).queryByRole('button', { name: '添加镜头' })).not.toBeInTheDocument()
    expect(within(node).getAllByRole('button', { name: '添加镜头' })).toHaveLength(1)
    expect(within(node).getByRole('button', { name: '添加镜头' })).toHaveClass('border-dashed')
    expect(within(node).getByTestId(`flow-shot-${shot.id}`)).toBeInTheDocument()
    expect(within(node).queryByTestId(`flow-timeline-${roll.id}`)).not.toBeInTheDocument()
    expect(within(node).queryByRole('button', { name: '生成镜头图' })).not.toBeInTheDocument()
  })

  test('场景与角色节点渲染只读阅览卡并可切换已有视图', async () => {
    const { session, entityStore } = makeWorld()
    const set = entityStore.getSet('set_001')!
    entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_set',
      topViewAssetId: 'asset_set_top',
      multiViewAssetId: 'asset_set_multi',
    })
    const character = entityStore.getCharacter('character_001')!
    entityStore.upsertCharacter({
      ...character,
      avatarAssetId: 'asset_character',
      look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [
        { assetId: 'asset_character_styling', role: 'reference', sortOrder: 0 },
        { assetId: 'asset_character_three', role: 'three_view', sortOrder: 1 },
      ] },
    })
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const setNode = await screen.findByTestId('flow-set-set_001')
    const setCard = within(setNode).getByTestId('production-entity-card-set_001')
    const setMedia = within(setCard).getByTestId('production-entity-media-set_001')
    expect(within(setMedia).getByRole('img', { name: '布景「旧货码头」堪景图' })).toBeInTheDocument()
    expect(within(setCard).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
    expect(within(setCard).queryByRole('button', { name: '删除堪景图' })).not.toBeInTheDocument()
    fireEvent.click(within(setCard).getByTestId('production-entity-image-set_001-1'))
    expect(within(setMedia).getByRole('img', { name: '旧货码头俯视图' })).toBeInTheDocument()

    const characterNode = screen.getByTestId('flow-character-character_001')
    const characterCard = within(characterNode).getByTestId('production-entity-card-character_001')
    const characterMedia = within(characterCard).getByTestId('production-entity-media-character_001')
    expect(within(characterMedia).getByRole('img', { name: '林萧' })).toBeInTheDocument()
    expect(within(characterCard).queryByRole('tab')).not.toBeInTheDocument()
    expect(within(characterCard).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
    fireEvent.click(within(characterCard).getByRole('button', { name: '定妆照' }))
    expect(within(characterMedia).getByRole('img', { name: '林萧定妆照' }))
      .toHaveAttribute('src', expect.stringContaining('asset_character_three'))
    expect(within(characterCard).queryByRole('button', { name: '三视图' })).not.toBeInTheDocument()
  })

  test('素材节点标题使用实体名称,不显示通用节点标题', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const setNode = await screen.findByTestId('flow-set-set_001')
    const setTitle = within(setNode).getByTestId('flow-set-set_001-title-row')
    expect(setTitle.firstElementChild).toHaveClass('justify-start')
    expect(within(setNode).queryByText('场景地点')).not.toBeInTheDocument()
    expect(within(setTitle).getByText('旧货码头')).toBeInTheDocument()
    const setIcon = setTitle.querySelector('[aria-hidden="true"]')
    expect(setIcon).toHaveClass('size-4', '[&_svg]:size-3.5')
    expect(setIcon?.querySelector('svg')).toHaveClass('size-3.5')
    expect(setTitle.closest('[data-testid$="-surface"]')).toBeNull()
    expect(within(setNode).getByTestId('production-entity-card-set_001')).toBeInTheDocument()
    const characterNode = screen.getByTestId('flow-character-character_001')
    const characterTitle = within(characterNode).getByTestId('flow-character-character_001-title-row')
    expect(within(characterNode).queryByText('出场角色')).not.toBeInTheDocument()
    expect(within(characterTitle).getByText('林萧')).toBeInTheDocument()
    expect(within(characterNode).getByTestId('production-entity-card-character_001')).toBeInTheDocument()
  })

  test('阅览卡整体可拖动,预览与图库控件仍排除画布拖拽', async () => {
    const { session, entityStore } = makeWorld()
    const set = entityStore.getSet('set_001')!
    entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_set',
      topViewAssetId: 'asset_set_top',
    })
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const setNode = await screen.findByTestId('flow-set-set_001')
    const setCard = within(setNode).getByTestId('production-entity-card-set_001')
    expect(setCard.closest('.nodrag')).toBeNull()
    expect(within(setNode).getByText('旧货码头').closest('.nodrag')).toBeNull()
    expect(
      within(setCard).getByRole('button', { name: '预览图片' }).closest('.nodrag'),
    ).not.toBeNull()
    expect(
      within(setCard).getByTestId('production-entity-image-set_001-1').closest('.nodrag'),
    ).not.toBeNull()
    expect(within(setCard).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
    expect(within(setCard).queryByRole('button', { name: '删除堪景图' })).not.toBeInTheDocument()
  })

  test('素材节点 hover 显示工具栏,选中后移出仍保持显示', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-set-set_001')
    const toolbarId = 'flow-set-set_001-toolbar'
    expect(screen.queryByTestId(toolbarId)).not.toBeInTheDocument()
    fireEvent.mouseEnter(node)
    const toolbar = screen.getByTestId(toolbarId)
    expect(within(toolbar).getByRole('button', { name: '与 Agent 讨论' })).toHaveClass('size-7')
    const remove = within(toolbar).getByRole('button', { name: '从当前胶片移除' })
    expect(within(toolbar).getAllByRole('button').at(-1)).toBe(remove)
    expect(remove).toHaveClass('size-7', 'enabled:hover:text-destructive', 'focus-visible:text-destructive')
    expect(within(toolbar).queryAllByRole('separator')).toHaveLength(0)
    fireEvent.mouseLeave(node)
    await waitFor(() => expect(screen.queryByTestId(toolbarId)).not.toBeInTheDocument())

    fireEvent.click(screen.getByTestId('rf-select-set:set_001'))
    expect(await screen.findByTestId(toolbarId)).toBeInTheDocument()
    fireEvent.mouseEnter(node)
    fireEvent.mouseLeave(node)
    expect(screen.getByTestId(toolbarId)).toBeInTheDocument()
  })

  test('工具栏悬浮在卡片上方并采用 Flora 式玻璃胶囊', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-set-set_001')
    fireEvent.mouseEnter(node)
    const toolbar = screen.getByTestId('flow-set-set_001-toolbar')
    expect(toolbar).toHaveClass(
      'w-fit',
      'bg-background/40',
      'hover:bg-background/75',
      'opacity-100',
      'group/toolbar',
      'text-popover-foreground',
      'h-9',
      'rounded-full',
      'backdrop-blur-2xl',
    )
    expect(within(toolbar).getByTestId('flow-set-set_001-toolbar-content')).toHaveClass(
      'opacity-50',
      'group-hover/toolbar:opacity-100',
      'group-focus-within/toolbar:opacity-100',
    )
    expect(toolbar).toHaveAttribute('data-node-toolbar-position', 'top')
    expect(toolbar).toHaveAttribute('data-node-toolbar-offset', '8')
    expect(toolbar).toHaveAttribute('data-node-toolbar-align', 'center')
    expect(screen.getByTestId('flow-set-set_001-title-row')).toBeInTheDocument()
    fireEvent.mouseOut(node, { relatedTarget: toolbar })
    expect(toolbar).toBeInTheDocument()
    fireEvent.mouseLeave(node)
  })

  test('工具栏移出节点后可直接移入并保持显示,离开后收起', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-set-set_001')
    fireEvent.mouseEnter(node)
    const toolbar = screen.getByTestId('flow-set-set_001-toolbar')
    fireEvent.mouseLeave(node)
    fireEvent.mouseEnter(toolbar)

    await new Promise((resolve) => window.setTimeout(resolve, 180))
    expect(toolbar).toBeInTheDocument()

    fireEvent.mouseLeave(toolbar)
    await waitFor(() =>
      expect(screen.queryByTestId('flow-set-set_001-toolbar')).not.toBeInTheDocument(),
    )
  })

  test('选中节点后发生画布数据重建,工具栏仍保持固定', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-set-set_001')
    const toolbarId = 'flow-set-set_001-toolbar'
    fireEvent.click(screen.getByTestId('rf-select-set:set_001'))
    expect(await screen.findByTestId(toolbarId)).toBeInTheDocument()

    // 拖动落盘会写 session 并重建 flow;选中态属于画布 UI,不应被业务数据同步清除。
    fireEvent.click(screen.getByTestId('rf-drag-stop-set:set_001'))
    await waitFor(() =>
      expect(screen.getByTestId('rf-node-set:set_001')).toHaveAttribute('data-x', '460'),
    )
    fireEvent.mouseEnter(node)
    fireEvent.mouseLeave(node)
    expect(screen.getByTestId(toolbarId)).toBeInTheDocument()
  })

  test('画面分镜和拍摄节点没有移除入口,拍摄设置位于上方 toolbar', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    for (const testId of [`flow-roll-node-${roll.id}`, `flow-shoot-node-${roll.id}`]) {
      const node = await screen.findByTestId(testId)
      fireEvent.mouseEnter(node)
      const toolbar = screen.getByTestId(`${testId}-toolbar`)
      expect(within(toolbar).getByRole('button', { name: '与 Agent 讨论' })).toBeInTheDocument()
      expect(within(toolbar).queryByRole('button', { name: '从当前胶片移除' })).not.toBeInTheDocument()
      if (testId.startsWith('flow-shoot-node-')) {
        expect(node).toHaveStyle({ width: '35.5556rem' })
        const preview = within(node).getByTestId(`flow-shoot-preview-${roll.id}`)
        expect(preview).toHaveAttribute(
          'data-aspect-ratio',
          '16:9',
        )
        const titleRow = within(node).getByTestId(`flow-shoot-node-${roll.id}-title-row`)
        expect(within(titleRow).getByTestId(`flow-shoot-status-${roll.id}`)).toHaveTextContent(/缺 \d+ 项/)
        expect(
          within(titleRow).getByTestId(`flow-shoot-status-${roll.id}`).querySelector('svg'),
        ).not.toBeNull()
        expect(within(preview).queryByTestId(`flow-shoot-status-${roll.id}`)).not.toBeInTheDocument()
        expect(within(preview).queryByTestId(`flow-shoot-slate-${roll.id}`)).not.toBeInTheDocument()
        expect(within(preview).queryByRole('img')).not.toBeInTheDocument()
        expect(within(node).queryByLabelText('拍摄设置摘要')).not.toBeInTheDocument()
        expect(within(toolbar).getByTestId(`flow-shoot-style-${roll.id}`)).toBeInTheDocument()
        expect(within(toolbar).getByTestId(`flow-shoot-toolbar-model-${roll.id}`)).toBeInTheDocument()
        expect(within(toolbar).getByTestId(`flow-shoot-aspect-trigger-${roll.id}`)).toHaveTextContent('16:9')
        expect(within(toolbar).getByTestId(`flow-shoot-resolution-trigger-${roll.id}`)).toHaveTextContent('720p')
        expect(within(toolbar).queryByTestId(`flow-shoot-settings-${roll.id}`)).not.toBeInTheDocument()
        expect(within(toolbar).queryByTestId(`flow-shoot-${roll.id}`)).not.toBeInTheDocument()
        const previewAction = within(preview).getByTestId(`flow-shoot-${roll.id}`)
        expect(previewAction).toHaveAttribute('aria-label', '开机拍摄')
        expect(previewAction).toHaveClass('size-9', 'rounded-full', 'enabled:bg-accent-action')
        expect(previewAction.closest('.absolute')).toHaveClass('right-2', 'bottom-2')
        expect(previewAction.querySelector('svg')).not.toBeNull()
      }
      fireEvent.mouseLeave(node)
    }
  })

  test('Chat 工具展开空白输入框,发送用户文字并引用当前节点', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)
    const prompts: Array<{
      text: string
      references: Array<Record<string, string>>
    }> = []
    const onPrompt = (event: Event) =>
      prompts.push((event as CustomEvent<(typeof prompts)[number]>).detail)
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    try {
      const testIds = [
        'flow-set-set_001',
        `flow-roll-node-${roll.id}`,
        `flow-shoot-node-${roll.id}`,
      ]
      const userMessages = ['调整布景氛围', '完善这一卷分镜', '检查拍摄设置']
      for (const [index, testId] of testIds.entries()) {
        const node = await screen.findByTestId(testId)
        fireEvent.mouseEnter(node)
        const toolbar = screen.getByTestId(`${testId}-toolbar`)
        const chatButton = within(toolbar).getByRole('button', { name: '与 Agent 讨论' })
        expect(chatButton.querySelector('svg')).not.toBeNull()
        fireEvent.click(chatButton)
        expect(prompts).toHaveLength(index)
        const input = within(toolbar).getByRole('textbox', { name: '发送给 Agent 的消息' })
        expect(input).toHaveValue('')
        expect(input).toHaveAttribute('placeholder', '告诉我你要做什么')
        expect(input).toHaveClass('placeholder:text-muted-foreground/50')
        expect(input).toHaveFocus()
        expect(input.className).not.toContain('focus-visible:border-')
        expect(input).toHaveClass('focus-visible:ring-0')
        const sendButton = within(toolbar).getByRole('button', { name: '发送到 Agent' })
        expect(sendButton).toBeDisabled()
        expect(sendButton.querySelector('svg')).not.toBeNull()
        fireEvent.change(input, { target: { value: userMessages[index] } })
        fireEvent.blur(input, { relatedTarget: sendButton })
        expect(input).toBeInTheDocument()
        fireEvent.click(sendButton)
        expect(prompts).toHaveLength(index + 1)
        expect(within(toolbar).queryByRole('textbox', { name: '发送给 Agent 的消息' })).not.toBeInTheDocument()
        fireEvent.mouseLeave(node)
      }
      expect(prompts.map((prompt) => prompt.text)).toEqual(userMessages)
      expect(prompts[0]?.references).toEqual([
        {
          type: 'production-node',
          nodeType: 'set',
          label: '旧货码头',
          entityId: 'set_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          rollId: roll.id,
        },
      ])
      expect(prompts[1]?.references[0]).toMatchObject({ nodeType: 'roll' })
      expect(prompts[2]?.references[0]).toMatchObject({ nodeType: 'shoot', entityId: roll.id })
      for (const prompt of prompts) {
        expect(prompt.text).not.toContain('set_001')
        expect(prompt.references[0]).toMatchObject({
          type: 'production-node',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          rollId: roll.id,
        })
      }
    } finally {
      window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
    }
  })

  test('Chat 输入框失焦到 Toolbar 外部后自动收起', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)
    const onPrompt = vi.fn()
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    try {
      const node = await screen.findByTestId('flow-set-set_001')
      fireEvent.mouseEnter(node)
      const toolbar = screen.getByTestId('flow-set-set_001-toolbar')
      fireEvent.click(within(toolbar).getByRole('button', { name: '与 Agent 讨论' }))
      const input = within(toolbar).getByRole('textbox', { name: '发送给 Agent 的消息' })
      fireEvent.change(input, { target: { value: '尚未发送的草稿' } })
      fireEvent.blur(input, { relatedTarget: document.body })
      expect(within(toolbar).queryByRole('textbox', { name: '发送给 Agent 的消息' })).not.toBeInTheDocument()
      expect(onPrompt).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
    }
  })

  test('移除素材只隐藏当前胶片的节点,不删除实体或影响其他胶片', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    upsertProductionShot(session, { rollId: rollA.id })
    upsertProductionShot(session, { rollId: rollB.id })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-character-character_001')
    fireEvent.mouseEnter(node)
    fireEvent.click(
      within(screen.getByTestId('flow-character-character_001-toolbar')).getByRole('button', {
        name: '从当前胶片移除',
      }),
    )
    await waitFor(() =>
      expect(screen.queryByTestId('flow-character-character_001')).not.toBeInTheDocument(),
    )
    expect(entityStore.getCharacter('character_001' as never)).toBeDefined()
    expect(session.getProductionRoll(rollA.id)?.hiddenNodeIds).toEqual([
      'character:character_001',
    ])
    expect(session.getProductionRoll(rollB.id)?.hiddenNodeIds).toBeUndefined()
    expect(screen.getByTestId('flow-set-set_001')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId(`roll-card-${rollB.id}`))
    expect(await screen.findByTestId('flow-character-character_001')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`roll-card-${rollA.id}`))
    await waitFor(() =>
      expect(screen.queryByTestId('flow-character-character_001')).not.toBeInTheDocument(),
    )
  })

  test('分镜保留可编辑描述，新增分镜交给模型分配时长', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const first = upsertProductionShot(session, { rollId: roll.id, order: 0 })
    renderView(session, entityStore)

    const node = await screen.findByTestId(`flow-shot-${first.id}`)
    // ShotDescriptionEditor 是 contenteditable(Tiptap),断言文本内容而非表单值。
    expect(node).toHaveTextContent('林萧把灯放在柜台上')
    const editor = within(node).getByRole('textbox')
    expect(editor).toBeInTheDocument()
    const editorShell = editor.closest('.flow-shot-editor')
    expect(editorShell).toHaveClass('max-h-28', 'overflow-y-auto', 'overscroll-contain', 'nowheel')
    expect(editorShell).not.toHaveClass('border')
    expect(editorShell).not.toHaveClass('focus-within:border-border')
    expect(within(node).queryByText('参考图')).not.toBeInTheDocument()

    const rollNode = screen.getByTestId(`flow-roll-node-${roll.id}`)
    fireEvent.click(within(rollNode).getByRole('button', { name: '添加镜头' }))
    const shots = session.getProductionShotsByRoll(roll.id)
    expect(shots).toHaveLength(2)
    expect(shots[1]!.order).toBe(1)
    expect(shots[1]!.rollId).toBe(roll.id)
    expect(shots[1]!.durationMs).toBeUndefined()
  })

  test('无溢出的分镜描述不再阻挡画布滚轮', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const shot = upsertProductionShot(session, { rollId: roll.id, order: 0 })
    renderView(session, entityStore)

    const node = await screen.findByTestId(`flow-shot-${shot.id}`)
    const editor = within(node).getByRole('textbox')
    const editorShell = editor.closest<HTMLElement>('.flow-shot-editor')!
    Object.defineProperty(editorShell, 'clientHeight', { configurable: true, value: 112 })
    Object.defineProperty(editorShell, 'scrollHeight', { configurable: true, value: 112 })

    fireEvent.wheel(editor, { deltaY: 120 })
    expect(editorShell).not.toHaveClass('nowheel')

    Object.defineProperty(editorShell, 'scrollHeight', { configurable: true, value: 400 })
    fireEvent.wheel(editor, { deltaY: 120 })
    expect(editorShell).toHaveClass('nowheel')
  })

  test('添加分镜入口从空卡片切换为节点底部的虚线按钮', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    const list = await screen.findByTestId(`flow-shot-list-${roll.id}`)
    const node = await screen.findByTestId(`flow-roll-node-${roll.id}`)
    await showRollToolbar(roll)
    const emptyButton = within(node).getByRole('button', { name: '添加镜头' })
    expect(within(node).getAllByRole('button', { name: '添加镜头' })).toHaveLength(1)
    expect(emptyButton).toHaveClass('h-32', 'border-dashed')
    fireEvent.click(emptyButton)
    const [first] = session.getProductionShotsByRoll(roll.id)
    expect(first).toMatchObject({ order: 0, text: '', rollId: roll.id })

    const firstCard = within(list).getByTestId(`flow-shot-${first!.id}`)
    const footerButton = within(node).getByRole('button', { name: '添加镜头' })
    expect(within(node).getAllByRole('button', { name: '添加镜头' })).toHaveLength(1)
    expect(footerButton).toHaveClass('w-full', 'border-dashed')
    expect(footerButton).not.toHaveClass('h-32')
    expect(firstCard).not.toContainElement(footerButton)
    fireEvent.click(footerButton)
    const shots = session.getProductionShotsByRoll(roll.id)
    expect(shots.map(({ order }) => order)).toEqual([0, 1])
    expect(shots[0]!.id).toBe(first!.id)
    expect(shots[1]).not.toHaveProperty('durationMs')
  })

  test('可以在旧数据中没有绑定胶片的分镜之后追加', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const first = upsertProductionShot(session, { rollId: roll.id, order: 0 })
    const legacy = upsertProductionShot(session, { order: 1 })
    renderView(session, entityStore)

    const node = await screen.findByTestId(`flow-roll-node-${roll.id}`)
    fireEvent.click(within(node).getByRole('button', { name: '添加镜头' }))
    expect(session.getProductionShotsByRoll(roll.id)).toMatchObject([
      { id: first.id, order: 0 },
      { id: legacy.id, order: 1, text: legacy.text },
      { order: 2, text: '' },
    ])
  })

  test('制片分镜中的中文引号对白整段着色,引号本身也在范围内', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const shot = upsertProductionShot(session, {
      rollId: roll.id,
      text: '林萧低声说：“别出声。”随后转身。',
    })
    renderView(session, entityStore)

    const node = await screen.findByTestId(`flow-shot-${shot.id}`)
    const highlight = await waitFor(() => {
      const element = node.querySelector('.dl-dialogue-highlight')
      expect(element).toBeInTheDocument()
      return element
    })
    expect(highlight).toHaveTextContent('“别出声。”')
  })

  test('分镜卡提供直接删除入口,不再使用省略号菜单', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const shot = upsertProductionShot(session, { rollId: roll.id, durationMs: 5000 })
    renderView(session, entityStore)

    const card = await screen.findByTestId(`flow-shot-${shot.id}`)
    const number = within(card).getByTestId(`flow-shot-number-${shot.id}`)
    expect(number).toHaveTextContent('01')
    expect(within(card).queryByText('5s')).not.toBeInTheDocument()
    expect(card).toHaveTextContent('从画布连入参考图')
    expect(within(card).queryByRole('button', { name: '选择草图' })).not.toBeInTheDocument()

    vi.mocked(toast.success).mockClear()
    fireEvent.click(within(card).getByRole('button', { name: '删除镜头 1' }))
    expect(session.getProductionShotsByRoll(roll.id)).toEqual([])
    expect(toast.success).not.toHaveBeenCalled()
  })

  test('分镜左侧展示草图并保留双击预览', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const shot = upsertProductionShot(session, {
      rollId: roll.id,
      imageAssetId: 'asset_shot',
    })
    renderView(session, entityStore)

    const card = await screen.findByTestId(`flow-shot-${shot.id}`)
    const editor = within(card).getByRole('textbox')
    const image = within(card).getByTestId(`flow-shot-image-${shot.id}`)
    expect(image.compareDocumentPosition(editor)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(card).queryByRole('button', { name: '替换草图' })).not.toBeInTheDocument()
    const canvasDoubleClick = vi.fn()
    card.addEventListener('dblclick', canvasDoubleClick)
    const shotImage = within(image).getByRole('img', { name: '镜头 1 的配图' })
    expect(shotImage).not.toHaveClass('cursor-zoom-in')
    fireEvent.doubleClick(shotImage)
    const preview = await screen.findByTestId('image-preview-overlay')
    expect(within(preview).getByRole('img')).toHaveAttribute('src', '/api/assets/asset_shot')
    expect(canvasDoubleClick).not.toHaveBeenCalled()
  })

  test('镜头在遮罩预览内可调整起幅和落幅并同步到左侧轮播', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        { id: 'pimage_opening', imageAssetId: 'asset_opening' },
        { id: 'pimage_middle_a', imageAssetId: 'asset_middle_a' },
        { id: 'pimage_middle_b', imageAssetId: 'asset_middle_b' },
        { id: 'pimage_closing', imageAssetId: 'asset_closing' },
      ].map((node) => ({ ...node, prompt: '', createdAt: 1, updatedAt: 1 })),
    })
    const shot = upsertProductionShot(session, {
      rollId: roll.id,
      referenceFrameNodeIds: ['pimage_opening', 'pimage_middle_a', 'pimage_middle_b', 'pimage_closing'],
    })
    renderView(session, entityStore)

    const card = within(await screen.findByTestId(`flow-shot-${shot.id}`))
    expect(screen.queryByRole('dialog', { name: '参考帧预览' })).not.toBeInTheDocument()
    expect(card.queryByRole('button', { name: '中间帧 1' })).not.toBeInTheDocument()
    fireEvent.click(card.getByRole('img', { name: '镜头 1 的配图' }))
    const preview = within(await screen.findByRole('dialog', { name: '参考帧预览' }))
    const middle = preview.getByRole('button', { name: '中间帧 2' })
    fireEvent.click(middle)
    expect(preview.getByRole('img', { name: '中间帧 2' })).toHaveAttribute('src', '/api/assets/asset_middle_b')
    fireEvent.keyDown(middle, { key: 'ArrowLeft' })
    fireEvent.keyDown(preview.getByRole('button', { name: '中间帧 1' }), { key: 'ArrowLeft' })
    fireEvent.keyDown(preview.getByRole('button', { name: '落幅' }), { key: 'ArrowLeft' })
    expect(session.getProductionShot(shot.id)?.referenceFrameNodeIds)
      .toEqual(['pimage_middle_b', 'pimage_opening', 'pimage_closing', 'pimage_middle_a'])
    expect(preview.getByRole('button', { name: '起幅' }).querySelector('img')).toHaveAttribute('src', '/api/assets/asset_middle_b')
    expect(preview.getByRole('button', { name: '落幅' }).querySelector('img')).toHaveAttribute('src', '/api/assets/asset_middle_a')

    fireEvent.click(preview.getByRole('button', { name: '关闭' }))
    expect(card.getByRole('img', { name: '镜头 1 的配图' })).toHaveAttribute('src', '/api/assets/asset_closing')
    fireEvent.click(card.getByRole('button', { name: '下一张图片' }))
    expect(card.getByRole('img', { name: '镜头 1 的配图' })).toHaveAttribute('src', '/api/assets/asset_middle_a')
  })

  test.each([false, true])('两张旧参考图也可交换起幅和落幅（起幅来自连线：%s）', async (linked) => {
    const { session, entityStore } = makeWorld()
    const node = { id: 'pimage_opening', imageAssetId: 'asset_opening', prompt: '', createdAt: 1, updatedAt: 1 }
    const roll = addRoll(session, { sceneId: 'scene_001', imageNodes: linked ? [node] : [] })
    const shot = upsertProductionShot(session, {
      rollId: roll.id, imageAssetId: 'asset_opening', referenceFrameAssetIds: ['asset_closing'],
      ...(linked ? { sketchSource: { kind: 'canvas', nodeId: node.id } } : {}),
    })
    renderView(session, entityStore)

    const card = within(await screen.findByTestId(`flow-shot-${shot.id}`))
    fireEvent.click(card.getByRole('img', { name: '镜头 1 的配图' }))
    const preview = within(await screen.findByRole('dialog', { name: '参考帧预览' }))
    fireEvent.keyDown(preview.getByRole('button', { name: '落幅' }), { key: 'ArrowLeft' })
    expect(preview.getByRole('button', { name: '起幅' }).querySelector('img')).toHaveAttribute('src', '/api/assets/asset_closing')
    expect(preview.getByRole('button', { name: '落幅' }).querySelector('img')).toHaveAttribute('src', '/api/assets/asset_opening')
    if (linked) {
      const saved = session.getProductionShot(shot.id)!
      const added = session.getProductionRoll(roll.id)?.imageNodes?.find(({ imageAssetId }) => imageAssetId === 'asset_closing')
      expect(added).toBeDefined()
      expect(saved.referenceFrameNodeIds).toEqual([added?.id, node.id])
    }
  })

  test('两卷胶片的智能补全开关相互隔离,缺省为智能补全', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      order: 0,
      referenceMode: 'manual',
    })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByRole('button', { name: '功能设置' }))
    expect(await screen.findByRole('switch', { name: '智能补全' })).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    fireEvent.click(await screen.findByRole('button', { name: '功能设置' }))
    expect(await screen.findByRole('switch', { name: '智能补全' })).toHaveAttribute('aria-checked', 'true')
    expect(session.getProductionRoll(rollA.id)).toMatchObject({ referenceMode: 'manual' })
  })

  test('一个镜头可连多张图，断线和删除节点只移除对应参考帧', async () => {
    const { session, entityStore } = makeWorld()
    const source = 'image:pimage_shot_reference'
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        {
          id: 'pimage_shot_reference' as ProductionImageNode['id'],
          name: '雨夜灯光',
          prompt: '',
          imageAssetId: 'asset_lighting',
          createdAt: 1,
          updatedAt: 1,
        },
        { id: 'pimage_shot_end', name: '落幅', prompt: '', imageAssetId: 'asset_ending', createdAt: 1, updatedAt: 1 },
      ],
    })
    const first = upsertProductionShot(session)
    const second = upsertProductionShot(session, { rollId: roll.id, order: 1 })
    renderView(session, entityStore)

    const firstCard = await screen.findByTestId(`flow-shot-${first.id}`)
    const secondCard = screen.getByTestId(`flow-shot-${second.id}`)
    const firstTarget = `image:shot:${first.id}`
    const secondTarget = `image:shot:${second.id}`
    const firstHandle = within(firstCard).getByTestId(`rf-handle-${firstTarget}`)
    const secondHandle = within(secondCard).getByTestId(`rf-handle-${secondTarget}`)
    expect(firstHandle).toHaveAttribute('data-handle-type', 'target')
    expect(firstHandle).toHaveAttribute('position', 'left')
    expect(secondHandle).toHaveAttribute('aria-label', '图片')
    const firstVisual = within(firstHandle).getByTestId('handle-visual-left')
    const secondVisual = within(secondHandle).getByTestId('handle-visual-left')
    expect(firstVisual).toHaveClass('opacity-0', 'group-hover/flow:opacity-100')
    expect(firstVisual.firstElementChild).toHaveClass('border-dashed')
    fireEvent.click(screen.getByTestId('rf-connect-start'))
    expect(firstVisual).toHaveClass('opacity-100')
    expect(secondVisual).toHaveClass('opacity-100')
    fireEvent.click(screen.getByTestId('rf-connect-end'))

    const firstConnection = { source, target: 'roll', targetHandle: firstTarget }
    const secondConnection = { ...firstConnection, targetHandle: secondTarget }
    const endingConnection = { ...firstConnection, source: 'image:pimage_shot_end' }
    const invalidConnection = { ...firstConnection, source: 'character:character_001' }
    const { onConnect, isValidConnection } = xyflowMocks.connectionHandlers.mock.lastCall![0]
    expect(isValidConnection(firstConnection)).toBe(true)
    expect(isValidConnection(secondConnection)).toBe(true)
    expect(isValidConnection(invalidConnection)).toBe(false)
    act(() => {
      onConnect(invalidConnection)
      onConnect(firstConnection)
      onConnect(firstConnection)
      onConnect(endingConnection)
      onConnect(secondConnection)
    })
    expect(session.getProductionShot(first.id)?.referenceFrameNodeIds).toEqual(['pimage_shot_reference', 'pimage_shot_end'])
    expect(session.getProductionShot(second.id)?.referenceFrameNodeIds).toEqual(['pimage_shot_reference'])
    expect(within(firstVisual).getByTestId('handle-connection-dot-left')).toBeInTheDocument()
    const secondEdge = screen.getByTestId(`rf-edge-${source}->roll:${secondTarget}`)
    expect(secondEdge).toHaveAttribute('data-target-handle', secondTarget)
    expect(xyflowMocks.connectionHandlers.mock.lastCall![0].isValidConnection(firstConnection)).toBe(false)

    act(() => {
      const current = session.getProductionRoll(roll.id)!
      session.upsertProductionRoll({
        ...current,
        imageNodes: current.imageNodes?.map((node) => node.id === 'pimage_shot_reference'
          ? { ...node, imageAssetId: 'asset_next_lighting' }
          : node),
      })
    })
    expect(within(secondCard).getByRole('img', { name: /的配图/ })).toHaveAttribute('src', '/api/assets/asset_next_lighting')
    fireEvent.click(screen.getByTestId(`rf-delete-${source}->roll:${firstTarget}`))
    expect(session.getProductionShot(first.id)?.referenceFrameNodeIds).toEqual(['pimage_shot_end'])
    expect(within(firstCard).getByRole('img', { name: /的配图/ })).toHaveAttribute('src', '/api/assets/asset_ending')
    expect(within(firstVisual).getByTestId('handle-connection-dot-left')).toBeInTheDocument()
    expect(screen.queryByTestId(`rf-edge-${source}->roll:${firstTarget}`)).not.toBeInTheDocument()
    expect(screen.getByTestId(`rf-edge-${source}->roll:${secondTarget}`)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId(`rf-delete-node-${source}`))
    expect(session.getProductionShot(second.id)?.referenceFrameNodeIds).toEqual([])
    expect(secondCard).toHaveTextContent('从画布连入参考图')
    expect(screen.queryByTestId(`rf-edge-${source}->roll:${secondTarget}`)).not.toBeInTheDocument()
  })

  test('从剧本导入草图时把所选胶片交给 Agent 判断', async () => {
    const { session, entityStore } = makeWorld()
    const opening = session.getShotsByScene('scene_001' as SceneId)[0]!
    session.upsertShot({ ...opening, assetId: 'asset_open' })
    const otherRoll = addRoll(session, { sceneId: opening.sceneId, order: 0 })
    const roll = addRoll(session, { sceneId: opening.sceneId, order: 1, name: '高潮段' })
    const blank = upsertProductionShot(session, { rollId: roll.id, order: 0, text: '保留制片描述' })
    const other = upsertProductionShot(session, { rollId: otherRoll.id })
    renderView(session, entityStore)
    fireEvent.click(await screen.findByTestId(`roll-select-${roll.id}`))

    const toolbar = await showRollToolbar(roll)
    const importButton = within(toolbar).getByRole('button', { name: '从剧本导入草图' })
    expect(within(toolbar).queryByRole('button', { name: '智能拆镜' })).not.toBeInTheDocument()
    const onPrompt = vi.fn()
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    try {
      fireEvent.click(importButton)
      expect(onPrompt).toHaveBeenCalledOnce()
      expect(onPrompt.mock.calls[0]![0].detail).toMatchObject({
        text: expect.stringContaining('import_production_sketches'),
        references: [{
          type: 'production-node', nodeType: 'roll', entityId: roll.id, rollId: roll.id,
          sceneId: roll.sceneId, episodeId: roll.episodeId, label: '高潮段',
        }],
      })
    } finally {
      window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
    }
    expect(session.getProductionShotsByRoll(roll.id)).toEqual([blank])
    expect(session.getProductionShotsByRoll(otherRoll.id)).toEqual([other])
  })

})

describe('ProductionView 胶片管理(卡条)', () => {
  test('「添加胶片」在当前场次末尾追加一卷并选中它,默认含一个 5 秒分镜', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId })
    upsertProductionShot(session, { rollId: rollA.id })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('production-add-roll'))
    const rolls = session.getProductionRollsByScene('scene_001' as SceneId)
    expect(rolls).toHaveLength(2)
    expect(rolls[1]!.order).toBe(1)
    const defaultShots = session.getProductionShotsByRoll(rolls[1]!.id)
    expect(defaultShots).toHaveLength(1)
    expect(defaultShots[0]).toMatchObject({ text: '', durationMs: 5000, order: 0 })
    // 新卷被选中:卡条高亮,画布立即显示默认分镜。
    expect(await screen.findByTestId(`roll-card-${rolls[1]!.id}`)).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(await screen.findByTestId(`flow-shot-${defaultShots[0]!.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`roll-card-${rolls[1]!.id}`)).toHaveAttribute('data-end-ms', '5000')
  })

  test('无胶片时画布显示带装饰插画和新建入口的整页空态', async () => {
    const { session, entityStore } = makeWorld()
    renderView(session, entityStore)

    const emptyState = await screen.findByTestId('production-no-roll')
    expect(within(emptyState).getByRole('heading', { name: '本场还没有胶片' })).toBeInTheDocument()
    expect(within(emptyState).getByText('添加第一卷，开始安排这场戏的镜头。')).toBeInTheDocument()
    expect(emptyState.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(emptyState).toHaveClass('min-h-0', 'flex-1', 'items-center', 'justify-center')
    expect(emptyState).not.toHaveClass('min-h-full')
    expect(screen.getByTestId('roll-strip')).toHaveClass('shrink-0')

    fireEvent.click(within(emptyState).getByRole('button', { name: '添加胶片' }))
    expect(session.getProductionRollsByScene('scene_001' as SceneId)).toHaveLength(1)
    expect(await screen.findByTestId('production-flow')).toBeInTheDocument()
  })

  test('胶片右键菜单重命名', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    fireEvent.contextMenu(await screen.findByTestId(`roll-card-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`roll-rename-${roll.id}`))
    const input = await screen.findByTestId(`roll-name-input-${roll.id}`)
    expect(input).toHaveAttribute('autocomplete', 'off')
    expect(input).toHaveAttribute('autocorrect', 'off')
    expect(input).toHaveAttribute('spellcheck', 'false')
    fireEvent.change(input, { target: { value: '高潮段' } })
    fireEvent.blur(input)
    expect(session.getProductionRoll(roll.id)!.name).toBe('高潮段')
    expect(await screen.findByTestId(`roll-select-${roll.id}`)).toHaveTextContent('高潮段')
  })

  test('空卷一键删除,卷 order 重排,选中回落到第一卷', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    upsertProductionShot(session, { rollId: rollA.id, text: 'A 卷分镜' })
    renderView(session, entityStore)

    // 选中 B 卷再删它。
    fireEvent.click(await screen.findByTestId(`roll-select-${rollB.id}`))
    fireEvent.contextMenu(await screen.findByTestId(`roll-card-${rollB.id}`))
    fireEvent.click(await screen.findByTestId(`roll-delete-${rollB.id}`))

    // 空卷直接删,无二次确认;选中回落第一卷。
    expect(screen.queryByTestId(`roll-confirm-${rollB.id}`)).not.toBeInTheDocument()
    const rolls = session.getProductionRollsByScene('scene_001' as SceneId)
    expect(rolls.map((r) => r.id)).toEqual([rollA.id])
    expect(await screen.findByTestId(`roll-card-${rollA.id}`)).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  test('非空卷删除需二次确认,确认后连分镜一起删', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const shot = upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    fireEvent.contextMenu(await screen.findByTestId(`roll-card-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`roll-delete-${roll.id}`))

    // 二次确认:标题是功能文字,数量在详情里。
    const dialog = await screen.findByTestId(`roll-confirm-${roll.id}`)
    expect(dialog).toHaveTextContent('删除胶片')
    expect(dialog).toHaveTextContent('1 个镜头')
    fireEvent.click(within(dialog).getByTestId(`roll-confirm-delete-${roll.id}`))

    expect(session.getProductionRoll(roll.id)).toBeUndefined()
    expect(session.getProductionShot(shot.id)).toBeUndefined()
    // 唯一一卷被删 → 画布空态。
    expect(await screen.findByTestId('production-no-roll')).toBeInTheDocument()
  })
  test('非选中胶片菜单复用拍摄参数控件并只写目标卷', async () => {
    const { session, entityStore } = makeWorld()
    const shared = {
      budgetSec: 15,
      artStyle: '写实电影',
      aspectRatio: '16:9',
      resolution: '720p',
      productionLevel: 'classic',
    } as const
    session.setProductionSettings(shared)
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      order: 1,
      budgetSec: 10,
      referenceMode: 'manual',
    })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)

    fireEvent.contextMenu(await screen.findByTestId(`roll-card-${rollB.id}`))
    fireEvent.click(await screen.findByTestId(`roll-shoot-settings-${rollB.id}`))
    const dialog = await screen.findByTestId(`roll-shoot-settings-dialog-${rollB.id}`)
    const inheritedAspect = within(dialog).getByTestId(`flow-shoot-aspect-${rollB.id}-16:9`)
    await waitFor(() => expect(inheritedAspect).toBeEnabled())
    expect(inheritedAspect).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByTestId(`flow-shoot-style-${rollB.id}-写实电影`)).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByTestId(`flow-shoot-aspect-${rollB.id}-4:3`)).toBeDisabled()
    expect(within(dialog).getByTestId(`flow-shoot-resolution-${rollB.id}-4k`)).toBeDisabled()

    fireEvent.click(within(dialog).getByTestId(`flow-shoot-aspect-${rollB.id}-9:16`))
    fireEvent.click(within(dialog).getByTestId(`flow-shoot-style-${rollB.id}-无风格`))

    expect(session.getProductionRoll(rollB.id)).toMatchObject({
      aspectRatio: '9:16',
      artStyle: '',
      budgetSec: 10,
      referenceMode: 'manual',
    })
    expect(session.getProductionRoll(rollB.id)!.resolution).toBeUndefined()
    expect(session.getProductionRoll(rollB.id)!.productionLevel).toBeUndefined()
    expect(session.getProductionRoll(rollA.id)!.aspectRatio).toBeUndefined()
    expect(session.getProductionRoll(rollA.id)!.artStyle).toBeUndefined()
    expect(session.getProductionSettings()).toEqual(shared)
    expect(screen.getByTestId(`roll-card-${rollA.id}`)).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId(`roll-card-${rollB.id}`)).not.toHaveAttribute('aria-current')
  })

  test('胶片菜单按本卷 Pro 覆盖切换画幅和分辨率能力', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      productionLevel: 'ultra',
      aspectRatio: '4:3',
      resolution: '4k',
    })
    const providers = structuredClone(VIDEO_PROVIDERS)
    providers.providers[0]!.modelModes[1] = {
      ...providers.providers[0]!.modelModes[1]!,
      model: 'seedance-pro-v1',
      available: true,
      capabilities: {
        ...VIDEO_CAPABILITIES,
        aspectRatios: ['4:3'],
        resolutions: ['4k'],
      },
    }
    const api = fakeApi(() => [], providers)
    renderView(session, entityStore, api)

    fireEvent.contextMenu(await screen.findByTestId(`roll-card-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`roll-shoot-settings-${roll.id}`))
    const dialog = await screen.findByTestId(`roll-shoot-settings-dialog-${roll.id}`)
    const aspect = within(dialog).getByTestId(`flow-shoot-aspect-${roll.id}-4:3`)
    await waitFor(() => expect(aspect).toBeEnabled())
    expect(aspect).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByTestId(`flow-shoot-resolution-${roll.id}-4k`)).toBeEnabled()
    expect(within(dialog).getByTestId(`flow-shoot-resolution-${roll.id}-4k`)).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByTestId(`flow-shoot-model-${roll.id}-pro`)).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('ProductionView 开拍链路(按卷)', () => {
  const shootableWorld = (interactiveProject?: InteractiveProject) => {
    const { session, entityStore } = makeWorld(interactiveProject)
    const character = entityStore.getCharacter('character_001')!
    entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_avatar_1' })
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    return { session, entityStore, roll }
  }

  test.each(['submit', 'job', 'poll'] as const)('拍摄失败通过弹窗提示，并可在关闭后重新开拍 (%s)', async (phase) => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const message = 'kling prompt exceeds 2500 chars after material binding'
    const error = { code: 'INVALID_REQUEST', message }
    let failedJob: VideoGenJobDto | undefined
    const api = fakeApi(() => failedJob ? [failedJob] : [], videoProvidersWithReferences())
    let submissions = 0
    const fetchFn: typeof fetch = async (url, init) => {
      if (init?.method === 'POST' && /\/video-gen\/(?:agent-)?jobs$/.test(String(url))) {
        submissions += 1
        if (submissions === 1) {
          if (phase === 'submit') return json({ error }, 400)
          const response = await api.fetchFn(url, init)
          const { job } = await response.clone().json() as { job: VideoGenJobDto }
          failedJob = { ...job, status: 'failed', error }
          return phase === 'job' ? json({ job: failedJob }) : response
        }
      }
      return api.fetchFn(url, init)
    }
    renderView(session, entityStore, { fetchFn })

    const shootButton = screen.getByTestId(`flow-shoot-${roll.id}`)
    await waitFor(() => expect(shootButton).toBeEnabled())
    fireEvent.click(shootButton)

    const alert = await screen.findByRole('alertdialog', { name: '拍摄失败' }, { timeout: 4000 })
    expect(alert).toHaveTextContent(message)
    expect(screen.getByTestId(`flow-shoot-node-${roll.id}`)).not.toHaveTextContent(message)
    fireEvent.click(within(alert).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    if (phase !== 'submit') {
      fireEvent.click(screen.getByRole('button', { name: '拍摄失败' }))
      const details = await screen.findByRole('alertdialog', { name: '拍摄失败' })
      expect(details).toHaveTextContent(message)
      fireEvent.click(within(details).getByRole('button', { name: '关闭' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    }
    fireEvent.click(shootButton)
    await waitFor(() => expect(submissions).toBe(2))
  })

  test('拍摄工具栏设置本卷时长并用于预检和开拍', async () => {
    const { session, entityStore, roll } = shootableWorld()
    const shot = upsertProductionShot(session, {
      rollId: roll.id, durationMs: 5500, imageAssetId: 'asset_sb_1',
    })
    const api = fakeApi(() => [], videoProvidersWithReferences({ durationRange: [4, 30] }))
    renderView(session, entityStore, api)

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.mouseEnter(screen.getByTestId(`flow-shoot-node-${roll.id}`))
    const toolbar = screen.getByTestId(`flow-shoot-node-${roll.id}-toolbar`)
    const control = within(toolbar).getByRole('button', { name: '拍摄时长' })
    expect(control).toHaveTextContent('6s')
    expect(api.calls.some((call) => call.url.endsWith('/preflight') && call.body?.durationSec === 6)).toBe(true)
    fireEvent.click(control)
    expect(screen.queryByRole('menuitemradio', { name: '3s' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitemradio', { name: '31s' })).not.toBeInTheDocument()
    for (let seconds = 4; seconds <= 30; seconds += 1) {
      expect(screen.getByRole('menuitemradio', { name: `${seconds}s` })).toBeInTheDocument()
    }
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '17s' }))

    expect(session.getProductionRoll(roll.id)?.shootDurationSec).toBe(17)
    expect(session.getProductionShot(shot.id)?.durationMs).toBe(5500)
    expect(control).toHaveTextContent('17s')
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    expect(api.calls.some((call) => call.url.endsWith('/preflight') && call.body?.durationSec === 17)).toBe(true)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => {
      expect(api.calls.find((call) => call.body?.rollId === roll.id)?.body?.durationSec).toBe(17)
    })
  })

  test('拍摄时长可以恢复自动计算', async () => {
    const { session, entityStore, roll } = shootableWorld()
    session.upsertProductionRoll({ ...roll, shootDurationSec: 10 })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    renderView(session, entityStore, fakeApi(() => [], videoProvidersWithReferences()))

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.mouseEnter(screen.getByTestId(`flow-shoot-node-${roll.id}`))
    const control = within(screen.getByTestId(`flow-shoot-node-${roll.id}-toolbar`))
      .getByRole('button', { name: '拍摄时长' })
    fireEvent.click(control)
    fireEvent.click(await screen.findByTestId(`flow-shoot-duration-${roll.id}-auto`))

    expect(session.getProductionRoll(roll.id)).not.toHaveProperty('shootDurationSec')
    expect(control).toHaveTextContent('5s')
  })

  test('拍摄预检发现不可用的分镜图时阻止提交，复查通过后恢复开拍', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_missing_storyboard' })
    const api = fakeApi(() => [], videoProvidersWithReferences())
    let storyboardAvailable = false
    const fetchFn: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/video-gen/preflight') && !storyboardAvailable) {
        return json({ error: { code: 'INVALID_BODY', message: 'The image for shot 1 is missing or unreadable' } }, 400)
      }
      return api.fetchFn(url, init)
    }
    renderView(session, entityStore, { fetchFn })

    const status = await screen.findByTestId(`flow-shoot-status-${roll.id}`)
    fireEvent.click(status)
    const missing = await screen.findByTestId(`flow-shoot-missing-${roll.id}`)
    expect(missing).toHaveTextContent('The image for shot 1 is missing or unreadable')
    const shoot = screen.getByTestId(`flow-shoot-${roll.id}`)
    expect(shoot).toBeDisabled()
    expect(api.calls.some((call) => call.body?.rollId === roll.id)).toBe(false)

    storyboardAvailable = true
    fireEvent.click(within(missing).getByRole('button', { name: '重新检查素材' }))
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    expect(shoot).toBeEnabled()
  })

  test('旧胶片时长低于所选模型下限时按下限提交', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 1000, imageAssetId: 'asset_sb_1' })
    const api = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, api)

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => {
      expect(api.calls.find((call) => call.body?.rollId === roll.id)?.body?.durationSec).toBe(4)
    })
  })

  test('开拍就绪清单列出缺项;分镜有图有时长后显示可以开拍', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, {
      rollId: roll.id,
      imageAssetId: 'asset_sb_1',
      durationMs: 5000,
    })
    renderView(session, entityStore, fakeApi(() => []))

    expect(await screen.findByTestId(`flow-shoot-ready-${roll.id}`)).toHaveAttribute(
      'aria-label',
      '可开拍',
    )
  })

  test('角色与布景资料超出视频 brief 上限时静默截断请求副本', async () => {
    const { session, entityStore, roll } = shootableWorld()
    const character = entityStore.getCharacter('character_001')!
    entityStore.upsertCharacter({
      ...character,
      appearance: '外貌'.repeat(426),
      bio: '小传'.repeat(282),
      look: {
        id: character.look?.id ?? 'look_1',
        name: character.look?.name ?? '默认造型',
        isDefault: true,
        stylingNote: '造型'.repeat(251),
        assets: character.look?.assets ?? [],
      },
    })
    const set = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...set, description: '布景'.repeat(286) })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const api = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, api)

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    expect(screen.queryByTestId(`flow-shoot-brief-truncated-${roll.id}`)).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() =>
      expect(
        api.calls.some(
          (call) => call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs'),
        ),
      ).toBe(true),
    )

    const brief = api.calls.find((call) => call.body?.rollId === roll.id)!.body!.brief as {
        characters: { appearance?: string; bio?: string; look?: { stylingNote?: string } }[]
        set: { description?: string }
      }
    const sent = brief.characters[0]!
    for (const text of [sent.appearance, sent.bio, sent.look?.stylingNote, brief.set.description]) {
      expect(text).toHaveLength(500)
      expect(text).toMatch(/…$/)
    }
    expect(entityStore.getCharacter('character_001')?.appearance).toHaveLength(852)
    expect(entityStore.getCharacter('character_001')?.look?.stylingNote).toHaveLength(502)
    expect(entityStore.getSet('set_001')?.description).toHaveLength(572)
  })

  test('整卷没有草图时，开拍按钮禁用并列出缺项', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id })
    renderView(session, entityStore)

    expect(screen.queryByTestId(`flow-shoot-missing-${roll.id}`)).not.toBeInTheDocument()
    fireEvent.click(await screen.findByTestId(`flow-shoot-status-${roll.id}`))
    const missing = await screen.findByTestId(`flow-shoot-missing-${roll.id}`)
    expect(missing).toHaveTextContent('开拍前还需完成')
    expect(missing).toHaveTextContent('至少一个镜头需要配图')
    const dots = missing.querySelectorAll('li > span[aria-hidden="true"]')
    expect(dots).toHaveLength(2)
    expect(missing).toHaveTextContent('视频生成未配置')
    expect(dots[0]).toHaveClass('bg-amber-400')
    expect(screen.getByTestId(`flow-shoot-${roll.id}`)).toBeDisabled()
  })

  test('参考图超出模型上限时通过拍摄节点状态提示展示', async () => {
    const { session, entityStore, roll } = shootableWorld()
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_overflow_loc' })
    upsertProductionShot(session, {
      rollId: roll.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_overflow',
    })
    const { fetchFn } = fakeApi(() => [], videoProvidersWithReferences({ maxReferenceImages: 2 }))
    renderView(session, entityStore, { fetchFn })

    const status = await screen.findByTestId(`flow-shoot-status-${roll.id}`)
    expect(status).toHaveAttribute('aria-label', '查看拍摄提示 1 条')
    expect(status).toHaveTextContent('拍摄提示')
    expect(
      screen.queryByText('镜头拼图占用 1 个名额，另有 1 张外观参考超出模型上限'),
    ).not.toBeInTheDocument()

    fireEvent.click(status)
    const missing = await screen.findByTestId(`flow-shoot-missing-${roll.id}`)
    expect(missing).toHaveTextContent('镜头拼图占用 1 个名额，另有 1 张外观参考超出模型上限')
    const dots = missing.querySelectorAll('li > span[aria-hidden="true"]')
    expect(dots).toHaveLength(1)
    expect(dots[0]).toHaveClass('bg-amber-400')
    expect(screen.getByTestId(`flow-shoot-${roll.id}`)).toBeEnabled()
  })

  test('开拍提交卷级 POST:sceneId/rollId/timeline/首帧=首个有图分镜/brief', async () => {
    const { session, entityStore, roll } = shootableWorld()
    const first = upsertProductionShot(session, {
      rollId: roll.id,
      order: 0,
      text: '开场',
      durationMs: 7000,
      imageAssetId: 'asset_sb_1',
    })
    upsertProductionShot(session, { rollId: roll.id, order: 1, text: '收尾', durationMs: 8000 })
    const { fetchFn, calls } = fakeApi(() => [])
    renderView(session, entityStore, { fetchFn })

    expect(await screen.findByTestId(`flow-shoot-ready-${roll.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))

    await waitFor(() => {
      expect(calls.some((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)).toBe(true)
    })
    const body = calls.find((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)!.body!
    expect(body).toMatchObject({
      sceneId: 'scene_001',
      rollId: roll.id,
      mode: 'image_to_video',
      durationSec: 15,
      firstFrameAssetId: 'asset_sb_1',
    })
    expect(body.timeline).toEqual([
      { text: '开场', shotId: first.id },
      { text: '收尾', shotId: expect.any(String) },
    ])
    // brief 时间轴 + 出场角色(并集)+ 场景地点。
    const brief = body.brief as {
      shots?: unknown[]
      characters?: { name: string }[]
      set?: { name: string } | null
    }
    expect(brief.shots).toHaveLength(2)
    expect(brief.characters?.map((character) => character.name)).toEqual(['林萧'])
    expect(brief.set?.name).toBe('旧货码头')
    expect(body).not.toHaveProperty('artStyle')
    expect(body).not.toHaveProperty('productionLevel')
    expect(body).toMatchObject({ aspectRatio: '16:9', resolution: '720p' })

    // POST 回显进入任务列表 → 开拍节点进入拍摄中状态。
    expect(await screen.findByTestId(`flow-shoot-busy-${roll.id}`)).toHaveAttribute(
      'aria-label',
      '拍摄中…',
    )
    const preview = screen.getByTestId(`flow-shoot-preview-${roll.id}`)
    expect(within(preview).getByTestId('media-busy')).toHaveAttribute('data-busy', 'true')
    expect(within(preview).getByTestId('media-busy').querySelector('canvas')).not.toBeNull()
  })

  test('provider 能力未加载时禁用开拍,加载后提交显性参考', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_delayed' })
    session.upsertProductionRoll({
      ...roll,
      referenceMode: 'manual',
    })
    const api = fakeApi(() => [], videoProvidersWithReferences())
    const delayed = delayedProviders(api.fetchFn)
    renderView(session, entityStore, { fetchFn: delayed.fetchFn })

    const shoot = await screen.findByTestId(`flow-shoot-${roll.id}`)
    expect(shoot).toBeDisabled()
    fireEvent.click(shoot)
    expect(api.calls.some((call) => call.body?.rollId === roll.id)).toBe(false)

    delayed.release()
    await waitFor(() => expect(shoot).toBeEnabled())
    fireEvent.click(shoot)
    await waitFor(() => expect(api.calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = api.calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.body).toMatchObject({
      referenceMode: 'manual',
      referenceImageAssetIds: ['asset_avatar_1'],
      storyboardAssetIds: ['asset_sb_delayed'],
    })
  })

  test('拍摄按镜头保留参考帧顺序，时间轴仍只有一条镜头描述', async () => {
    const { session, entityStore, roll } = shootableWorld()
    session.upsertProductionRoll({
      ...roll,
      imageNodes: [
        { id: 'pimage_opening', imageAssetId: 'asset_opening' },
        { id: 'pimage_middle_a', imageAssetId: 'asset_middle_a' },
        { id: 'pimage_middle_b', imageAssetId: 'asset_middle_b' },
        { id: 'pimage_closing', imageAssetId: 'asset_closing' },
      ].map((node) => ({ ...node, prompt: '', createdAt: 1, updatedAt: 1 })),
    })
    upsertProductionShot(session, {
      rollId: roll.id, durationMs: 5000, text: '摄影机沿码头缓慢前推，全程无切镜。',
      referenceFrameNodeIds: ['pimage_opening', 'pimage_middle_b', 'pimage_middle_a', 'pimage_closing'],
    })
    const api = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn: api.fetchFn })

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(api.calls.find((call) => call.body?.rollId === roll.id)?.body).toMatchObject({
      storyboardAssetIds: [['asset_opening', 'asset_middle_b', 'asset_middle_a', 'asset_closing']],
      timeline: [{ text: '摄影机沿码头缓慢前推，全程无切镜。' }],
    }))
  })

  test('拍摄智能模式锚定画布全部卡片(布景 + 角色)并走 agent-jobs', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, {
      rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_agent', text: '林萧穿过码头',
    })
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_video_loc', multiViewAssetId: 'asset_video_multi' })
    const character = entityStore.getCharacter('character_001')!
    entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_video_character' })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.url).toContain('/video-gen/agent-jobs')
    expect(post.body).toMatchObject({
      referenceMode: 'agent',
      referenceMissingPolicy: 'skip',
      referenceImageAssetIds: ['asset_video_loc', 'asset_video_multi', 'asset_video_character'],
      autoReferences: false,
      storyboardAssetIds: ['asset_sb_agent'],
    })
    const brief = post.body!.brief as { references: string[]; characters: unknown[] }
    expect(brief.references).toEqual([
      '布景「旧货码头」堪景图',
      '布景「旧货码头」多视角图(空间结构与机位关系参考)',
      '角色「林萧」形象图',
    ])
    expect(brief.characters).toHaveLength(1)
    expect(post.body!.timeline).toEqual([
      { text: '林萧穿过码头', shotId: expect.any(String) },
    ])
    expect(post.body).not.toHaveProperty('firstFrameAssetId')
  })

  test('拍摄固定画幅使用全部显性参考(画布卡片)并走普通 jobs', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_manual' })
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_video_loc_not_manual' })
    session.upsertProductionRoll({
      ...roll,
      referenceMode: 'manual',
    })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.url).toContain('/video-gen/jobs')
    expect(post.url).not.toContain('/video-gen/agent-jobs')
    expect(post.body).toMatchObject({
      referenceMode: 'manual',
      referenceMissingPolicy: 'skip',
      referenceImageAssetIds: ['asset_video_loc_not_manual', 'asset_avatar_1'],
      autoReferences: false,
      storyboardAssetIds: ['asset_sb_manual'],
    })
    expect((post.body!.brief as { references: string[] }).references).toEqual([
      '布景「旧货码头」堪景图', '角色「林萧」形象图',
    ])
  })

  test('关闭分镜图参考后改用首帧并保留外观参考', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, {
      rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_first_frame',
    })
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_storyboard_off_loc' })
    session.upsertProductionRoll({
      ...roll,
      referenceMode: 'manual',
    })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    fireEvent.click(await screen.findByRole('button', { name: '功能设置' }))
    const toggle = await screen.findByTestId(`production-storyboard-reference-${roll.id}`)
    expect(toggle).toHaveAttribute('data-on', 'true')
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(session.getProductionRoll(roll.id)).toMatchObject({ useStoryboardReference: false })
    })

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.body).toMatchObject({
      firstFrameAssetId: 'asset_sb_first_frame',
      referenceImageAssetIds: ['asset_storyboard_off_loc', 'asset_avatar_1'],
    })
    expect(post.body).not.toHaveProperty('storyboardAssetIds')
  })

  test('拍摄 Agent adaptive 走 Agent 并保留布景锚点', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_adaptive_agent' })
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_adaptive_loc' })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    fireEvent.click(await screen.findByTestId(`flow-shoot-aspect-trigger-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`flow-shoot-aspect-${roll.id}-adaptive`))
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.url).toContain('/video-gen/agent-jobs')
    expect(post.body).toMatchObject({
      aspectRatio: 'adaptive', referenceMode: 'agent', referenceImageAssetIds: ['asset_adaptive_loc', 'asset_avatar_1'],
    })
  })

  test('拍摄显性 adaptive 走 Agent 但锁显性参考集合', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_adaptive_manual' })
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_adaptive_manual_loc' })
    session.upsertProductionRoll({
      ...roll,
      referenceMode: 'manual',
    })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    fireEvent.click(await screen.findByTestId(`flow-shoot-aspect-trigger-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`flow-shoot-aspect-${roll.id}-adaptive`))
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.url).toContain('/video-gen/agent-jobs')
    expect(post.body).toMatchObject({
      aspectRatio: 'adaptive',
      referenceMode: 'manual',
      referenceImageAssetIds: ['asset_adaptive_manual_loc', 'asset_avatar_1'],
      storyboardAssetIds: ['asset_sb_adaptive_manual'],
      autoReferences: false,
    })
    expect((post.body!.brief as { references: string[] }).references).toEqual(['布景「旧货码头」堪景图', '角色「林萧」形象图'])
  })

  test('模型禁止混用时仍可提交分镜参考和外观图', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_mixed' })
    const setEntity = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...setEntity, imageAssetId: 'asset_mixed_loc' })
    session.upsertProductionRoll({
      ...roll,
      referenceMode: 'manual',
    })
    const { fetchFn, calls } = fakeApi(
      () => [], videoProvidersWithReferences({ mixedReferences: false }),
    )
    renderView(session, entityStore, { fetchFn })

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.body).toMatchObject({
      storyboardAssetIds: ['asset_sb_mixed'],
      referenceImageAssetIds: ['asset_mixed_loc', 'asset_avatar_1'],
      autoReferences: false,
    })
    expect(post.body).not.toHaveProperty('firstFrameAssetId')
    expect((post.body!.timeline as { keyframeAssetId?: string }[])[0]?.keyframeAssetId).toBeUndefined()
  })

  test('拍摄布景缺少参考图时提示但仍创建任务', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_no_set_ref' })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.some((call) => call.body?.rollId === roll.id)).toBe(true))
    const post = calls.find((call) => call.body?.rollId === roll.id)!
    expect(post.body!.referenceImageAssetIds).toEqual(['asset_avatar_1'])
    expect(vi.mocked(toast.info)).toHaveBeenCalledWith('缺少参考图，已继续生成')
    expect(await screen.findByTestId(`flow-shoot-busy-${roll.id}`)).toBeInTheDocument()
  })

  test('拍摄参数单字段只写当前胶片,切卷继承与覆盖互不影响', async () => {
    const user = userEvent.setup()
    const { session, entityStore } = makeWorld()
    const shared = {
      budgetSec: 15,
      artStyle: '写实电影',
      aspectRatio: '16:9',
      resolution: '720p',
      productionLevel: 'classic',
    } as const
    session.setProductionSettings(shared)
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)

    fireEvent.click(await screen.findByTestId(`flow-shoot-aspect-trigger-${rollA.id}`))
    const aspectA = await screen.findByTestId(`flow-shoot-aspect-${rollA.id}-9:16`)
    await waitFor(() => expect(aspectA).not.toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(aspectA)

    expect(session.getProductionRoll(rollA.id)).toMatchObject({ aspectRatio: '9:16' })
    expect(session.getProductionRoll(rollA.id)!.artStyle).toBeUndefined()
    expect(session.getProductionRoll(rollA.id)!.resolution).toBeUndefined()
    expect(session.getProductionRoll(rollA.id)!.productionLevel).toBeUndefined()
    expect(session.getProductionRoll(rollB.id)!.aspectRatio).toBeUndefined()
    expect(session.getProductionSettings()).toEqual(shared)

    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    const triggerB = await screen.findByTestId(`flow-shoot-aspect-trigger-${rollB.id}`)
    act(() => triggerB.focus())
    await user.keyboard('{Enter}')
    expect(await screen.findByTestId(`flow-shoot-aspect-${rollB.id}-16:9`)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId(`flow-shoot-aspect-${rollB.id}-9:16`)).toHaveAttribute('aria-pressed', 'false')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(triggerB).toHaveFocus())

    fireEvent.click(screen.getByTestId(`roll-select-${rollA.id}`))
    const triggerA = await screen.findByTestId(`flow-shoot-aspect-trigger-${rollA.id}`)
    act(() => triggerA.focus())
    await user.keyboard('{Enter}')
    expect(await screen.findByTestId(`flow-shoot-aspect-${rollA.id}-9:16`)).toHaveAttribute('aria-pressed', 'true')
    expect(session.getProductionSettings()).toEqual(shared)
  })

  test('两卷的开拍请求分别使用胶片覆盖、共享继承和显式无风格', async () => {
    const { session, entityStore } = shootableWorld()
    session.setProductionSettings({
      budgetSec: 15,
      artStyle: '写实电影',
      aspectRatio: '16:9',
      resolution: '720p',
      productionLevel: 'classic',
    })
    const rollA = session.getProductionRollsByScene('scene_001' as SceneId)[0]!
    session.upsertProductionRoll({
      ...rollA,
      artStyle: '复古胶片',
      aspectRatio: '9:16',
      resolution: '1080p',
      productionLevel: 'ultra',
    })
    const rollB = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      order: 1,
      artStyle: '',
      aspectRatio: '1:1',
      resolution: '720p',
      productionLevel: 'classic',
    })
    upsertProductionShot(session, {
      rollId: rollA.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_roll_a',
      text: 'A 卷画面',
    })
    upsertProductionShot(session, {
      rollId: rollB.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_roll_b',
      text: 'B 卷画面',
    })
    const providers = videoProvidersWithReferences({ mixedReferences: false })
    providers.providers[0]!.modelModes[1] = {
      ...providers.providers[0]!.modelModes[1]!,
      model: 'seedance-pro-v1',
      available: true,
    }
    const { fetchFn, calls } = fakeApi(() => [], providers)
    const fetchStyle = vi.fn(async () => new Response('retro preview', {
      headers: { 'content-type': 'image/webp' },
    }))
    vi.stubGlobal('fetch', fetchStyle)
    const upload = vi.fn(async () => ({ assetId: 'asset_retro_style' }))
    renderView(session, entityStore, { fetchFn, upload })

    expect(await screen.findByTestId(`flow-shoot-ready-${rollA.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${rollA.id}`))
    await waitFor(() => {
      expect(calls.some((call) => call.body?.rollId === rollA.id)).toBe(true)
    })

    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    expect(await screen.findByTestId(`flow-shoot-ready-${rollB.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${rollB.id}`))
    await waitFor(() => {
      expect(calls.some((call) => call.body?.rollId === rollB.id)).toBe(true)
    })

    const videoA = calls.find((call) => call.body?.rollId === rollA.id)!.body!
    expect(videoA).toMatchObject({
      aspectRatio: '9:16',
      resolution: '1080p',
      model: 'seedance-pro-v1',
      artStyle: '复古胶片',
      brief: { artStyle: '复古胶片' },
    })
    expect(videoA.prompt).toContain('复古胶片风格')
    expect(videoA.storyboardAssetIds).toEqual(['asset_sb_roll_a'])
    expect((videoA.referenceImageAssetIds as string[])[0]).toBe('asset_retro_style')
    expect((videoA.brief as { references: string[] }).references[0]).toMatch(/风格参考图.*色彩/)
    const preflightA = calls.find((call) => call.url.endsWith('/video-gen/preflight') &&
      (call.body?.storyboardAssetIds as string[] | undefined)?.[0] === 'asset_sb_roll_a')!.body!
    expect(preflightA.referenceImageAssetIds).toEqual(videoA.referenceImageAssetIds)
    expect(fetchStyle).toHaveBeenCalledExactlyOnceWith('/production/styles/retro.webp')
    expect(upload).toHaveBeenCalledTimes(1)

    const videoB = calls.find((call) => call.body?.rollId === rollB.id)!.body!
    expect(videoB).toMatchObject({
      aspectRatio: '1:1',
      resolution: '720p',
      model: 'doubao-seedance-2-5-260628',
    })
    expect(videoB).not.toHaveProperty('productionLevel')
    expect((videoB as { artStyle?: string }).artStyle).toBe('')
    expect(videoB.brief).not.toHaveProperty('artStyle')
    expect(videoB.prompt).not.toContain('写实电影')
    expect(videoB.referenceImageAssetIds).not.toContain('asset_retro_style')
  })

  test('拍摄节点设置画幅后,开拍携带 aspectRatio', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, {
      rollId: roll.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_1',
    })
    const { fetchFn, calls } = fakeApi(() => [])
    renderView(session, entityStore, { fetchFn })

    // 模式、画幅、分辨率各有独立 toolbar 菜单;能力之外的画幅/4K/Pro 保留但禁用。
    const shootNode = await screen.findByTestId(`flow-shoot-node-${roll.id}`)
    fireEvent.click(within(shootNode).getByTestId(`flow-shoot-aspect-trigger-${roll.id}`))
    const aspectOption = await screen.findByTestId(`flow-shoot-aspect-${roll.id}-9:16`)
    expect(aspectOption).toHaveAttribute('aria-label', '竖屏 9:16')
    expect(aspectOption.closest('[data-slot="dropdown-menu-positioner"]')).toHaveAttribute(
      'data-collision-boundary',
      'custom',
    )
    expect(screen.getByTestId(`flow-shoot-aspect-${roll.id}-4:3`)).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    fireEvent.click(aspectOption)

    fireEvent.click(within(shootNode).getByTestId(`flow-shoot-resolution-trigger-${roll.id}`))
    const resolutionOption = screen.getByTestId(`flow-shoot-resolution-${roll.id}-4k`)
    expect(resolutionOption).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(resolutionOption.closest('[data-slot="dropdown-menu-positioner"]')).toHaveAttribute(
      'data-collision-boundary',
      'custom',
    )
    expect(screen.queryByTestId(`flow-shoot-resolution-${roll.id}-480p`)).not.toBeInTheDocument()

    fireEvent.click(within(shootNode).getByTestId(`flow-shoot-toolbar-model-${roll.id}`))
    const modeOption = screen.getByTestId(`flow-shoot-model-${roll.id}-pro`)
    expect(modeOption).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(modeOption.closest('[data-slot="dropdown-menu-positioner"]')).toHaveAttribute(
      'data-collision-boundary',
      'custom',
    )
    expect(screen.getByTestId(`flow-shoot-model-${roll.id}-standard`)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId(`flow-shoot-continuity-${roll.id}`)).not.toBeInTheDocument()
    expect(screen.queryByTestId(`flow-shoot-keyframe-${roll.id}`)).not.toBeInTheDocument()

    expect(await screen.findByTestId(`flow-shoot-ready-${roll.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => {
      expect(calls.some((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)).toBe(true)
    })
    const body = calls.find((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)!.body!
    expect(body.aspectRatio).toBe('9:16')
  })

  test('互动影片制片使用项目画幅并隐藏胶片画幅选项', async () => {
    const { session, entityStore, roll } = shootableWorld({ aspectRatio: '9:16', variables: [], flows: [] })
    session.upsertProductionRoll({ ...roll, aspectRatio: '16:9' })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const { fetchFn, calls } = fakeApi(() => [])
    renderView(session, entityStore, { fetchFn })

    expect(await screen.findByTestId(`flow-shoot-preview-${roll.id}`)).toHaveAttribute('data-aspect-ratio', '9:16')
    expect(screen.queryByTestId(`flow-shoot-aspect-trigger-${roll.id}`)).not.toBeInTheDocument()
    fireEvent.contextMenu(screen.getByTestId(`roll-card-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`roll-shoot-settings-${roll.id}`))
    const dialog = await screen.findByTestId(`roll-shoot-settings-dialog-${roll.id}`)
    expect(within(dialog).queryByText('画幅比例')).not.toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(dialog).not.toBeInTheDocument())

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(calls.find(({ body }) => body?.rollId === roll.id)?.body).toMatchObject({ aspectRatio: '9:16' }))
  })

  test('画面风格展示电影和动画片例，可更新旧风格后开拍', async () => {
    const { session, entityStore, roll } = shootableWorld()
    session.upsertProductionRoll({ ...roll, artStyle: '黄金逆光' })
    upsertProductionShot(session, {
      rollId: roll.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_1',
    })
    const { fetchFn, calls } = fakeApi(() => [])
    renderView(session, entityStore, { fetchFn })

    fireEvent.click(await screen.findByTestId(`flow-shoot-style-${roll.id}`))
    const preset = await screen.findByTestId(`flow-shoot-style-${roll.id}-复古胶片`)
    expect(preset).toHaveTextContent('复古胶片')
    expect(within(preset).getByTestId(`flow-style-thumb-${roll.id}-复古胶片`)).toHaveAttribute(
      'src',
      '/production/styles/retro.webp',
    )
    const stylePicker = within(preset.closest('[data-slot="popover-content"]')!)
    const covers = stylePicker.getAllByTestId(/^flow-style-thumb-/)
    expect(covers).toHaveLength(16)
    expect(new Set(covers.map((cover) => cover.getAttribute('src'))).size).toBe(16)
    expect(stylePicker.getByTestId(`flow-style-thumb-${roll.id}-烛光古典`)).toHaveAttribute(
      'src',
      '/production/styles/candlelight.webp',
    )
    expect(stylePicker.getByTestId(`flow-style-thumb-${roll.id}-粉彩对称`)).toHaveAttribute(
      'src',
      '/production/styles/symmetry.webp',
    )
    const medieval = stylePicker.getByTestId(`flow-shoot-style-${roll.id}-中世纪史诗`)
    expect(medieval).toHaveTextContent('片例 · 《天国王朝》')
    expect(within(medieval).getByTestId(`flow-style-thumb-${roll.id}-中世纪史诗`)).toHaveAttribute(
      'src',
      '/production/styles/medieval.webp',
    )
    const ming = stylePicker.getByTestId(`flow-shoot-style-${roll.id}-明代古装`)
    expect(ming).toHaveTextContent('片例 · 《绣春刀》')
    expect(within(ming).getByTestId(`flow-style-thumb-${roll.id}-明代古装`)).toHaveAttribute(
      'src',
      '/production/styles/mingperiod.webp',
    )
    expect(stylePicker.queryByTestId(`flow-shoot-style-${roll.id}-黄金逆光`)).not.toBeInTheDocument()
    expect(stylePicker.queryByTestId(`flow-shoot-style-${roll.id}-彩光惊悚`)).not.toBeInTheDocument()
    expect(stylePicker.getByTestId(`flow-shoot-style-${roll.id}-日式手绘动画`)).toHaveTextContent('片例 · 《千与千寻》')
    expect(stylePicker.getByTestId(`flow-shoot-style-${roll.id}-美式漫画动画`)).toHaveTextContent('片例 · 《蜘蛛侠：平行宇宙》')
    expect(preset).toHaveTextContent('柔化高光、胶片颗粒与泛暖色彩')
    expect(preset).toHaveTextContent('片例 · 《留校联盟》')
    expect(stylePicker.getByText('当前风格 · 黄金逆光')).toBeInTheDocument()
    expect(session.getProductionRoll(roll.id)?.artStyle).toBe('黄金逆光')
    expect(screen.queryByText('内置预设')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('自定义美术风格')).not.toBeInTheDocument()
    const reset = stylePicker.getByTestId(`flow-shoot-style-${roll.id}-无风格`)
    expect(reset).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(preset)
    expect(preset).toHaveAttribute('aria-pressed', 'true')
    expect(reset).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(reset)
    expect(reset).toHaveAttribute('aria-pressed', 'true')
    const candlelight = stylePicker.getByTestId(`flow-shoot-style-${roll.id}-烛光古典`)
    expect(candlelight).toHaveTextContent('片例 · 《巴里·林登》')
    const animation = stylePicker.getByTestId(`flow-shoot-style-${roll.id}-国风三维动画`)
    expect(animation).toHaveTextContent('片例 · 《长安三万里》')
    const semirealistic = stylePicker.getByTestId(`flow-shoot-style-${roll.id}-半写实厚涂`)
    expect(within(semirealistic).getByTestId(`flow-style-thumb-${roll.id}-半写实厚涂`)).toHaveAttribute(
      'src',
      '/production/styles/semirealistic.webp',
    )
    fireEvent.click(semirealistic)
    expect(semirealistic).toHaveAttribute('aria-pressed', 'true')
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))

    await waitFor(() => {
      expect(calls.some((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)).toBe(true)
    })
    const body = calls.find((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)!.body!
    expect(body.artStyle).toBe('semirealistic')
    expect((body.brief as { artStyle?: string }).artStyle).toBe('semirealistic')
    expect(body.referenceImageAssetIds).toEqual([])
  })

  test('胶片在不同供应商之间选择模型，并用该模型的能力预检和开拍', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const capabilities = VIDEO_CAPABILITIES as VideoGenProviderDto['capabilities']
    const klingCapabilities = {
      ...capabilities,
      resolutions: ['1080p'],
      aspectRatios: ['9:16'],
    }
    const higgsfield: VideoGenProviderDto = {
      id: 'higgsfield',
      label: 'Higgsfield',
      defaultModel: 'seedance-2.5',
      capabilities,
      modelModes: [],
      models: [
        { id: 'seedance-2.5', label: 'Seedance 2.5', capabilities },
        { id: 'kling-4.0', label: 'Kling 4.0', capabilities: klingCapabilities },
      ],
    }
    const { fetchFn, calls } = fakeApi(() => [], {
      ...VIDEO_PROVIDERS,
      providers: [...VIDEO_PROVIDERS.providers, higgsfield],
    })
    renderView(session, entityStore, { fetchFn })

    const shootNode = await screen.findByTestId(`flow-shoot-node-${roll.id}`)
    fireEvent.click(within(shootNode).getByTestId(`flow-shoot-toolbar-model-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`flow-shoot-model-${roll.id}-higgsfield-kling-4.0`))
    expect(session.getProductionRoll(roll.id)).toMatchObject({ provider: 'higgsfield', model: 'kling-4.0' })
    expect(within(shootNode).getByTestId(`flow-shoot-aspect-trigger-${roll.id}`)).toHaveTextContent('9:16')
    expect(within(shootNode).getByTestId(`flow-shoot-resolution-trigger-${roll.id}`)).toHaveTextContent('1080p')

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    const selection = { provider: 'higgsfield', model: 'kling-4.0', resolution: '1080p', aspectRatio: '9:16' }
    await waitFor(() => {
      expect(calls.find((call) => /\/video-gen\/(agent-jobs|jobs)$/.test(call.url) && call.body)?.body).toMatchObject(selection)
    })
    expect(calls.some((call) => call.url.endsWith('/preflight') && call.body?.model === 'kling-4.0')).toBe(true)
  })

  test('Provider 配置 Pro 后可选择,开拍提交显式模型 ID', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, {
      rollId: roll.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_1',
    })
    const providers = structuredClone(VIDEO_PROVIDERS)
    providers.providers[0]!.modelModes[1] = {
      ...providers.providers[0]!.modelModes[1]!,
      model: 'seedance-pro-v1',
      available: true,
      capabilities: {
        ...providers.providers[0]!.modelModes[1]!.capabilities,
        aspectRatios: ['9:16'],
        resolutions: ['1080p', '4k'],
      },
    }
    const { fetchFn, calls } = fakeApi(() => [], providers)
    renderView(session, entityStore, { fetchFn })

    const shootNode = await screen.findByTestId(`flow-shoot-node-${roll.id}`)
    fireEvent.click(within(shootNode).getByTestId(`flow-shoot-toolbar-model-${roll.id}`))
    const pro = await screen.findByTestId(`flow-shoot-model-${roll.id}-pro`)
    expect(pro).not.toHaveAttribute('aria-disabled', 'true')
    expect(pro).toHaveTextContent('seedance-pro-v1')
    fireEvent.click(pro)
    expect(within(shootNode).getByTestId(`flow-shoot-aspect-trigger-${roll.id}`)).toHaveTextContent('9:16')
    expect(within(shootNode).getByTestId(`flow-shoot-preview-${roll.id}`)).toHaveAttribute('data-aspect-ratio', '9:16')
    expect(within(shootNode).getByTestId(`flow-shoot-preview-${roll.id}`)).toHaveStyle({
      aspectRatio: '1080 / 1920',
    })
    await waitFor(() =>
      expect(screen.getByTestId(`flow-shoot-node-${roll.id}`)).toHaveStyle({ width: '20rem' }),
    )
    const resolutionTrigger = within(shootNode).getByTestId(`flow-shoot-resolution-trigger-${roll.id}`)
    expect(resolutionTrigger).toHaveTextContent('1080p')
    fireEvent.click(resolutionTrigger)
    expect(await screen.findByTestId(`flow-shoot-resolution-${roll.id}-1080p`)).toHaveAttribute('aria-checked', 'true')
    const resolution4k = await screen.findByTestId(`flow-shoot-resolution-${roll.id}-4k`)
    expect(resolution4k).not.toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(resolution4k)
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))

    await waitFor(() => {
      expect(calls.some((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)).toBe(true)
    })
    const body = calls.find((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)!.body!
    expect(body.model).toBe('seedance-pro-v1')
    expect(session.getProductionRoll(roll.id)!.model).toBe('seedance-pro-v1')
    expect(body.aspectRatio).toBe('9:16')
    expect(body.resolution).toBe('4k')
  })

  test('MiniMax H3 默认显示 768p，可保存并提交 2K', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const capabilities = {
      ...(VIDEO_CAPABILITIES as VideoGenProviderDto['capabilities']),
      resolutions: ['480p', '768p', '2k'],
    }
    const provider: VideoGenProviderDto = {
      id: 'minimax-video',
      label: 'MiniMax H3',
      defaultModel: 'MiniMax-H3',
      capabilities,
      modelModes: [],
      models: [{ id: 'MiniMax-H3', label: 'MiniMax H3', capabilities }],
    }
    const { fetchFn, calls } = fakeApi(() => [], {
      ...VIDEO_PROVIDERS,
      providers: [...VIDEO_PROVIDERS.providers, provider],
    })
    renderView(session, entityStore, { fetchFn })

    const shootNode = await screen.findByTestId(`flow-shoot-node-${roll.id}`)
    fireEvent.click(within(shootNode).getByTestId(`flow-shoot-toolbar-model-${roll.id}`))
    fireEvent.click(await screen.findByTestId(`flow-shoot-model-${roll.id}-minimax-video-MiniMax-H3`))
    const trigger = within(shootNode).getByTestId(`flow-shoot-resolution-trigger-${roll.id}`)
    expect(trigger).toHaveTextContent('768p')
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByTestId(`flow-shoot-resolution-${roll.id}-2k`))
    expect(trigger).toHaveTextContent('2K')
    expect(session.getProductionRoll(roll.id)?.resolution).toBe('2k')
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))

    const selection = { provider: 'minimax-video', model: 'MiniMax-H3', resolution: '2k' }
    await waitFor(() => {
      expect(calls.find((call) => /\/video-gen\/(agent-jobs|jobs)$/.test(call.url) && call.body)?.body).toMatchObject(selection)
    })
    expect(calls.find((call) => call.url.endsWith('/preflight') && call.body?.model === 'MiniMax-H3')?.body).toMatchObject(selection)
  })

  test('道具参考卡按当前卷分镜 @道具 收集,切卷跟随变化', async () => {
    const { session, entityStore } = makeWorld()
    entityStore.upsertProp({ id: 'prop_001' as never, name: '手提灯', createdAt: 1 })
    entityStore.upsertProp({ id: 'prop_002' as never, name: '黄铜罗盘', createdAt: 1 })
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    // rollA 两个分镜 @同一道具:去重;rollB @另一个。
    upsertProductionShot(session, {
      rollId: rollA.id,
      order: 0,
      mentions: [{ propId: 'prop_001' as never, name: '手提灯', index: 0 }],
    })
    upsertProductionShot(session, {
      rollId: rollA.id,
      order: 1,
      mentions: [{ propId: 'prop_001' as never, name: '手提灯', index: 0 }],
    })
    upsertProductionShot(session, {
      rollId: rollB.id,
      order: 0,
      mentions: [{ propId: 'prop_002' as never, name: '黄铜罗盘', index: 0 }],
    })
    renderView(session, entityStore)

    expect(await screen.findByTestId('flow-prop-prop_001')).toBeInTheDocument()
    expect(screen.queryByTestId('flow-prop-prop_002')).not.toBeInTheDocument()

    // 切到 rollB:道具卡换成本卷 @到的。
    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    expect(await screen.findByTestId('flow-prop-prop_002')).toBeInTheDocument()
    expect(screen.queryByTestId('flow-prop-prop_001')).not.toBeInTheDocument()
  })

  test('尾帧接力:同场第二卷以第一卷最近成片的尾帧为首帧', async () => {
    const { session, entityStore, roll: rollA } = shootableWorld()
    upsertProductionShot(session, {
      rollId: rollA.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_1',
    })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    upsertProductionShot(session, {
      rollId: rollB.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_2',
    })

    // rollA 的已成片 job(带 rollId),尾帧 asset_lf1。
    const done = sceneJob({
      request: {
        prompt: 'p',
        mode: 'image_to_video',
        aspectRatio: '16:9',
        durationSec: 5,
        resolution: '720p',
        sceneId: 'scene_001',
        rollId: rollA.id,
      },
      lastFrameAssetId: 'asset_lf1',
    })
    const { fetchFn, calls } = fakeApi(() => [done])
    renderView(session, entityStore, { fetchFn })

    // rollA 的成片区渲染选中版本(未显式选择时回落到最新成功版本)。
    const video = await screen.findByTestId(`flow-video-${rollA.id}`)
    expect(video).toHaveAttribute(
      'src',
      '/api/assets/asset_vid1',
    )
    const shootA = screen.getByTestId(`flow-shoot-node-${rollA.id}`)
    const titleRow = within(shootA).getByTestId(`flow-shoot-node-${rollA.id}-title-row`)
    expect(await within(titleRow).findByTestId(`flow-shoot-completed-${rollA.id}`)).toHaveAttribute(
      'aria-label',
      '已成片',
    )
    expect(within(shootA).getByTestId(`flow-video-play-${rollA.id}`)).toHaveAttribute(
      'aria-label',
      '播放视频',
    )
    expect(within(shootA).getByTestId(`flow-video-play-${rollA.id}`)).toHaveClass(
      'pointer-events-none', 'opacity-0', 'group-hover/flow:opacity-100',
    )
    expect(
      within(within(shootA).getByTestId(`flow-shoot-node-${rollA.id}-toolbar`)).queryByTestId(
        `flow-shoot-${rollA.id}`,
      ),
    ).not.toBeInTheDocument()
    const preview = within(shootA).getByTestId(`flow-shoot-preview-${rollA.id}`)
    const reshoot = within(preview).getByTestId(`flow-shoot-${rollA.id}`)
    expect(reshoot).toHaveAccessibleName('重新拍摄')
    expect(reshoot).toHaveClass('size-9', 'rounded-full', 'bg-white!')
    const versionStrip = within(shootA).getByTestId(`flow-version-strip-${rollA.id}`)
    const surface = within(shootA).getByTestId(`flow-shoot-node-${rollA.id}-surface`)
    expect(surface).not.toContainElement(versionStrip)
    expect(versionStrip).toHaveClass('opacity-0', 'group-hover/flow:opacity-100')
    const history = versionStrip.querySelector('ol')
    expect(history).toHaveClass(
      'group/version-strip',
      'bg-background/40',
      'hover:bg-background/80',
    )
    expect(history?.querySelector('li > div')).toHaveClass(
      'opacity-50',
      'group-hover/version-strip:opacity-100',
      'group-focus-within/version-strip:opacity-100',
    )
    expect(within(versionStrip).getByTestId('flow-version-select-vjob_x')).toHaveAttribute(
      'aria-current',
      'true',
    )

    // rollB 尾帧接力 → 选中 B 卷,首帧用 rollA 的尾帧而不是自己的分镜图。
    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    await screen.findByTestId(`flow-shoot-ready-${rollB.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${rollB.id}`))
    await waitFor(() => {
      expect(
        calls.some(
          (call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body?.rollId === rollB.id,
        ),
      ).toBe(true)
    })
    const post = calls.find((call) => call.body?.rollId === rollB.id)
    expect(post!.body!.firstFrameAssetId).toBe('asset_lf1')
  })

  test('版本缩略图从中间向两侧展开,当前版本大一号且可直接切换', async () => {
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const oldJob = sceneJob({
      id: 'vjob_old',
      assetIds: ['asset_old'],
      request: {
        prompt: 'p',
        mode: 'image_to_video',
        aspectRatio: '16:9',
        durationSec: 5,
        resolution: '720p',
        sceneId: 'scene_001',
        rollId: roll.id,
      },
      createdAt: 40,
      updatedAt: 40,
    })
    const newJob = { ...oldJob, id: 'vjob_new', assetIds: ['asset_new'], createdAt: 60, updatedAt: 60 }
    const api = fakeApi(() => [newJob, oldJob], videoProvidersWithReferences(), 10)
    renderView(session, entityStore, api)

    const strip = await screen.findByTestId(`flow-version-strip-${roll.id}`)
    const oldVersion = within(strip).getByTestId('flow-version-select-vjob_old')
    const currentVersion = within(strip).getByTestId('flow-version-select-vjob_new')
    expect(currentVersion).toHaveAttribute('aria-current', 'true')
    expect(currentVersion).toHaveClass('h-7', 'w-10')
    expect(oldVersion).not.toHaveAttribute('aria-current')
    expect(oldVersion).toHaveClass('h-5', 'w-7')
    expect(oldVersion.closest('li')).toHaveStyle({ '--version-shift': '11px' })
    expect(currentVersion.closest('li')).toHaveStyle({ '--version-shift': '-11px' })
    expect(within(strip).queryByTestId(/^flow-version-remove-/)).not.toBeInTheDocument()

    fireEvent.click(oldVersion)
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.videoSelectedAssetId).toBe('asset_old'),
    )
    expect(screen.getByTestId(`flow-video-${roll.id}`)).toHaveAttribute('src', '/api/assets/asset_old')
    expect(api.calls.some((call) => call.body?.rollId === roll.id)).toBe(false)
  })

  test.each(['sync', 'poll'] as const)('新视频生成完成后自动指向最新版本 (%s)', async (phase) => {
    const { session, entityStore, roll } = shootableWorld()
    const otherRoll = addRoll(session, { sceneId: roll.sceneId })
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const oldJob = sceneJob({
      id: 'vjob_old',
      assetIds: ['asset_old'],
      request: {
        prompt: 'p',
        mode: 'image_to_video',
        aspectRatio: '16:9',
        durationSec: 5,
        resolution: '720p',
        sceneId: 'scene_001',
        rollId: roll.id,
      },
      createdAt: 40,
      updatedAt: 40,
    })
    session.upsertProductionRoll({ ...roll, videoSelectedAssetId: 'asset_old' })
    const previousJob = { ...oldJob, id: 'vjob_previous', assetIds: ['asset_previous'], createdAt: 60, updatedAt: 60 }
    let jobs = [previousJob, oldJob]
    let completedJob: VideoGenJobDto | undefined
    const api = fakeApi(() => jobs, videoProvidersWithReferences(), 10)
    const fetchFn: typeof fetch = async (url, init) => {
      const response = await api.fetchFn(url, init)
      if (init?.method === 'POST' && /\/video-gen\/(?:agent-)?jobs$/.test(String(url))) {
        const { job } = await response.clone().json() as { job: VideoGenJobDto }
        completedJob = { ...job, status: 'succeeded', assetIds: ['asset_new'], updatedAt: 120 }
        if (phase === 'sync') return json({ job: completedJob })
      }
      return response
    }
    renderView(session, entityStore, { fetchFn })

    fireEvent.click(await screen.findByTestId(`roll-card-${roll.id}`))
    expect(await screen.findByTestId(`flow-video-${roll.id}`)).toHaveAttribute('src', '/api/assets/asset_old')
    const shootButton = screen.getByTestId(`flow-shoot-${roll.id}`)
    await waitFor(() => expect(shootButton).toBeEnabled())
    fireEvent.click(shootButton)
    if (phase === 'poll') {
      const preview = screen.getByTestId(`flow-shoot-preview-${roll.id}`)
      const overlay = within(preview).getByTestId('media-busy')
      expect(overlay).toHaveAttribute('data-busy', 'true')
      expect(overlay.querySelector('canvas')).not.toBeNull()
      await waitFor(() => expect(completedJob).toBeDefined())
      fireEvent.click(screen.getByTestId(`roll-card-${otherRoll.id}`))
      expect(await screen.findByTestId(`flow-shoot-node-${otherRoll.id}`)).toBeInTheDocument()
      jobs = [completedJob!, ...jobs]
    }
    await waitFor(
      () => expect(session.getProductionRoll(roll.id)?.videoSelectedAssetId).toBe('asset_new'),
      { timeout: 5000 },
    )
    if (phase === 'poll') fireEvent.click(screen.getByTestId(`roll-card-${roll.id}`))
    expect(await screen.findByTestId(`flow-video-${roll.id}`)).toHaveAttribute('src', '/api/assets/asset_new')
    expect(screen.getByTestId('flow-version-select-vjob_new')).toHaveAttribute('aria-current', 'true')
    const preview = screen.getByTestId(`flow-shoot-preview-${roll.id}`)
    expect(within(preview).getByTestId('media-busy')).toHaveAttribute('data-busy', 'false')
  })

  test('成片可通过放大按钮或双击进入预览,点遮罩或按 Escape 关闭', async () => {
    const user = userEvent.setup()
    const { session, entityStore, roll } = shootableWorld()
    upsertProductionShot(session, { rollId: roll.id, durationMs: 5000, imageAssetId: 'asset_sb_1' })
    const done = sceneJob({})
    renderView(session, entityStore, fakeApi(() => [done]))

    const shoot = await screen.findByTestId(`flow-shoot-node-${roll.id}`)
    fireEvent.mouseEnter(shoot)
    const toolbar = within(shoot).getByRole('toolbar', { name: '节点操作' })
    const expand = within(toolbar).getByTestId(`flow-video-expand-${roll.id}`)
    expect(expand).toHaveAttribute('aria-label', '放大播放')
    await user.click(expand)

    const overlay = await screen.findByTestId('video-preview-overlay')
    expect(overlay).toHaveAttribute('role', 'dialog')
    expect(overlay).toHaveAccessibleName('视频预览')
    expect(overlay).toHaveClass(
      'top-1/2',
      'left-1/2',
      '-translate-x-1/2',
      '-translate-y-1/2',
      'w-fit',
    )
    const close = within(overlay).getByRole('button', { name: '关闭预览' })
    expect(close).toHaveClass('size-12', 'rounded-full')
    expect(close.parentElement).toHaveClass('absolute', 'bottom-full', 'sm:left-full')
    const player = within(overlay).getByTestId('video-preview-player')
    expect(player).toHaveAttribute('src', '/api/assets/asset_vid1')
    expect(player).toHaveAttribute('autoplay')
    expect(player).toHaveAttribute('controls')
    expect(player).toHaveClass(
      'max-h-[calc(100dvh-9rem)]',
      'max-w-[calc(100dvw-2rem)]',
      'object-contain',
    )

    fireEvent.keyDown(overlay, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('video-preview-overlay')).not.toBeInTheDocument()
    })
    expect(expand).toHaveFocus()

    await user.keyboard('{Enter}')
    const reopened = await screen.findByTestId('video-preview-overlay')
    await user.click(within(reopened).getByRole('button', { name: '关闭预览' }))
    await waitFor(() => expect(reopened).not.toBeInTheDocument())
    expect(expand).not.toHaveFocus()

    const inlineVideo = within(shoot).getByTestId(`flow-video-${roll.id}`) as HTMLVideoElement
    expect(inlineVideo).not.toHaveClass('cursor-zoom-in')
    vi.spyOn(inlineVideo, 'paused', 'get').mockReturnValue(false)
    const pause = vi.spyOn(inlineVideo, 'pause').mockImplementation(() => {})
    const canvasDoubleClick = vi.fn()
    shoot.addEventListener('dblclick', canvasDoubleClick)
    fireEvent.doubleClick(inlineVideo)
    const doubleClickOverlay = await screen.findByTestId('video-preview-overlay')
    expect(within(doubleClickOverlay).getByTestId('video-preview-player')).toHaveAttribute('src', '/api/assets/asset_vid1')
    expect(pause).toHaveBeenCalledOnce()
    expect(canvasDoubleClick).not.toHaveBeenCalled()
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]')!
    expect(backdrop).toBeInTheDocument()
    fireEvent.click(backdrop)
    await waitFor(() => {
      expect(screen.queryByTestId('video-preview-overlay')).not.toBeInTheDocument()
    })
  })

  test('从成片预览只收录选中的成片版本', async () => {
    const user = userEvent.setup()
    const { session, entityStore, roll } = shootableWorld()
    const oldJob = sceneJob({ id: 'vjob_old', assetIds: ['asset_old'], lastFrameAssetId: 'asset_last_frame' })
    const newJob = sceneJob({ id: 'vjob_new', assetIds: ['asset_new'], createdAt: 60 })
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/media-library/directories') {
        return Response.json({ directories: [{ id: 'takes', name: '候选成片' }] })
      }
      if (url === '/api/dramas/drama_test/media-library' && init?.method === 'POST') {
        return Response.json({ id: 'collected' }, { status: 201 })
      }
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetch)
    renderView(session, entityStore, {
      ...fakeApi(() => [newJob, oldJob]),
      assetUrl: (id) => `/api/dramas/drama_test/assets/${id}`,
    })

    await user.click(await screen.findByTestId('flow-version-select-vjob_old'))
    await user.click(screen.getByTestId(`flow-video-expand-${roll.id}`))
    const preview = screen.getByRole('dialog', { name: '视频预览' })
    expect(within(preview).getByTestId('video-preview-player')).toHaveAttribute('src', '/api/dramas/drama_test/assets/asset_old')
    await user.click(within(preview).getByRole('button', { name: '加入媒体集' }))

    const dialog = within(screen.getByRole('dialog', { name: '加入媒体集' }))
    expect(dialog.queryByRole('group', { name: '收录范围' })).not.toBeInTheDocument()
    const title = dialog.getByText(/胶片 1 · V1/).textContent
    await user.click(await dialog.findByRole('button', { name: '候选成片' }))
    await user.click(dialog.getByRole('button', { name: '确认收录' }))
    expect(fetch).toHaveBeenCalledWith('/api/dramas/drama_test/media-library', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ title, members: [{ assetId: 'asset_old' }], directoryIds: ['takes'] }),
    }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '加入媒体集' })).not.toBeInTheDocument())
    expect(preview).toBeVisible()
  })

  test('尾帧接力跨场次:下一场首卷自动接力上一场末卷', async () => {
    const { session, entityStore, roll: rollA } = shootableWorld()
    upsertProductionShot(session, {
      rollId: rollA.id,
      durationMs: 5000,
      imageAssetId: 'asset_sb_1',
    })
    // scene_002 也可拍:地点已绑定,无出场角色,一卷一个有图分镜。
    const rollB = addRoll(session, { sceneId: 'scene_002' as SceneId })
    upsertProductionShot(session, {
      rollId: rollB.id,
      sceneId: 'scene_002' as ProductionShot['sceneId'],
      durationMs: 5000,
      imageAssetId: 'asset_sb_2',
    })

    const done = sceneJob({ lastFrameAssetId: 'asset_lf1' })
    const { fetchFn, calls } = fakeApi(() => [done])
    renderView(session, entityStore, { fetchFn })

    // 不设置 continuity:上一卷有尾帧即自动接力。

    // scene_002 首卷接力 scene_001 末卷(旧 job 无 rollId,归到场第一卷 rollA)。
    fireEvent.click(screen.getByTestId('scene-rail-item-scene_002'))
    expect(await screen.findByTestId(`flow-shoot-ready-${rollB.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${rollB.id}`))
    await waitFor(() => {
      expect(
        calls.some(
          (call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body?.rollId === rollB.id,
        ),
      ).toBe(true)
    })
    const post = calls.find((call) => call.body?.rollId === rollB.id)
    expect(post!.body!.firstFrameAssetId).toBe('asset_lf1')
  })

  test('提交拼图时按镜头顺序解析剧本草图和最新画布图片，并保留空镜位', async () => {
    const { session, entityStore, roll } = shootableWorld()
    const scriptShot = session.getShotsByScene('scene_001' as SceneId)[0]!
    session.upsertShot({ ...scriptShot, assetId: 'asset_sb_1' })
    const nodeId = 'pimage_shot_link' as ProductionImageNode['id']
    session.upsertProductionRoll({
      ...roll,
      imageNodes: [{ id: nodeId, prompt: '', imageAssetId: 'asset_sb_3', createdAt: 1, updatedAt: 1 }],
    })
    upsertProductionShot(session, { rollId: roll.id, order: 0, sourceShotId: scriptShot.id, text: '开场' })
    upsertProductionShot(session, { rollId: roll.id, order: 1, text: '停顿约两秒' })
    upsertProductionShot(session, {
      rollId: roll.id, order: 2, text: '收尾',
      imageAssetId: 'asset_outdated', sketchSource: { kind: 'canvas', nodeId },
    })
    const { fetchFn, calls } = fakeApi(() => [], videoProvidersWithReferences())
    renderView(session, entityStore, { fetchFn })

    expect(await screen.findByTestId(`flow-shoot-ready-${roll.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))

    await waitFor(() => {
      expect(calls.some((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)).toBe(true)
    })
    const body = calls.find((call) => call.body?.rollId === roll.id)?.body
    expect(body?.storyboardAssetIds).toEqual(['asset_sb_1', null, 'asset_sb_3'])
    expect(body).not.toHaveProperty('firstFrameAssetId')
    expect(body?.timeline).toEqual(['开场', '停顿约两秒', '收尾'].map((text) => ({ text, shotId: expect.any(String) })))
  })

  test('只接受首帧的模型使用首个有图分镜和文本时间轴', async () => {
    const { session, entityStore, roll } = shootableWorld()
    const first = upsertProductionShot(session, {
      rollId: roll.id,
      order: 0,
      durationMs: 5000,
      imageAssetId: 'asset_sb_1',
    })
    upsertProductionShot(session, { rollId: roll.id, order: 1, durationMs: 5000, imageAssetId: 'asset_sb_2' })
    const { fetchFn, calls } = fakeApi(() => [])
    renderView(session, entityStore, { fetchFn })

    expect(await screen.findByTestId(`flow-shoot-ready-${roll.id}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))

    await waitFor(() => {
      expect(calls.some((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)).toBe(true)
    })
    const body = calls.find((call) => (call.url.includes('/video-gen/jobs') || call.url.includes('/video-gen/agent-jobs')) && call.body)!.body!
    expect(body.firstFrameAssetId).toBe('asset_sb_1')
    expect(body.timeline).toEqual([
      { text: '林萧把灯放在柜台上', shotId: first.id },
      { text: '林萧把灯放在柜台上', shotId: expect.any(String) },
    ])
  })
})

describe('ProductionView 主题与 OMITTED 过滤', () => {
  test('画布 colorMode 跟随应用主题(深色 → dark)', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, { sceneId: 'scene_001' as SceneId })
    render(
      // next-themes 的 resolvedTheme 不看 forcedTheme,用 defaultTheme 驱动。
      <ThemeProvider attribute="class" defaultTheme="dark">
        <AppRuntimeContext.Provider
          value={{
            dramaId: 'drama_test',
            session,
            entityStore,
            assetStore: { upload: async () => ({ assetId: 'a' }), url: (id: string) => `/api/assets/${id}` },
            persistence: {
              flush: async () => {},
              getStatus: () => ({ state: 'idle' }) as never,
              dispose: () => {},
            },
          }}
        >
          <ProductionView />
        </AppRuntimeContext.Provider>
      </ThemeProvider>,
    )
    // next-themes 的 resolvedTheme 不看 forcedTheme,用 defaultTheme 驱动;
    // 首帧即 dark(state 初始化同步读取),无需等待 effect。
    expect(await screen.findByTestId('react-flow')).toHaveAttribute('data-colormode', 'dark')
  })

  test('未挂载 ThemeProvider 时回落 system', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)
    expect(await screen.findByTestId('react-flow')).toHaveAttribute('data-colormode', 'system')
  })

  test('没有 OMITTED 场次时筛选仍可操作', async () => {
    const { session, entityStore } = makeWorld()
    renderView(session, entityStore)

    const trigger = await screen.findByTestId('production-show-omitted')
    expect(trigger).toBeEnabled()
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-label', 'OMITTED 场次已显示')
    expect(trigger.querySelector('svg')).not.toBeNull()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  test('OMITTED 场次默认不出现在场次导航', async () => {
    const { session, entityStore } = makeWorld()
    setSceneOmitted(session, { sceneId: 'scene_002' as SceneId, omitted: true })
    renderView(session, entityStore)

    const rail = await screen.findByTestId('scene-rail')
    expect(within(rail).getByText(SCENE_HEADINGS[0]!)).toBeInTheDocument()
    expect(within(rail).queryByText(SCENE_HEADINGS[1]!)).not.toBeInTheDocument()
    expect(within(rail).getByText(SCENE_HEADINGS[2]!)).toBeInTheDocument()
    // 过滤器使用图标表达当前隐藏状态,不再显示计数文本。
    const trigger = screen.getByRole('button', { name: 'OMITTED 场次已隐藏' })
    expect(trigger.querySelector('svg')).not.toBeNull()
  })

  test('打开「显示已省略」后 OMITTED 场次置灰出现在导航,点选后画布照常显示', async () => {
    const { session, entityStore } = makeWorld()
    setSceneOmitted(session, { sceneId: 'scene_002' as SceneId, omitted: true })
    renderView(session, entityStore)

    const trigger = screen.getByTestId('production-show-omitted')
    fireEvent.click(trigger)
    const rail = await screen.findByTestId('scene-rail')
    const item = within(rail).getByTestId('scene-rail-item-scene_002')
    expect(item.closest('[data-omitted="true"]')).not.toBeNull()
    expect(trigger).toHaveAttribute('aria-label', 'OMITTED 场次已显示')
    expect(trigger.querySelector('svg')).not.toBeNull()

    fireEvent.click(item)
    // 画布照常:本场无卷,显示「还没有胶片」引导即算选中成功。
    expect(await screen.findByTestId('production-no-roll')).toBeInTheDocument()
  })

  test('场次导航没有「从制片中移除」入口', async () => {
    const { session, entityStore } = makeWorld()
    renderView(session, entityStore)
    const rail = await screen.findByTestId('scene-rail')
    expect(within(rail).queryByRole('button', { name: /从制片中移除/ })).not.toBeInTheDocument()
  })
})

async function chooseProductionAddAction(action: string) {
  const toolbar = await screen.findByTestId('production-toolbar')
  const name = action.startsWith('upload-') ? '上传文件' : action === 'imageGen' || action === 'text' ? '新建生成式卡片' : '资源管理器'
  fireEvent.click(within(toolbar).getByRole('button', { name }))
  fireEvent.click(await screen.findByTestId(action.startsWith('upload-') ? `production-${action}` : `production-add-${action}`))
}

describe('ProductionView 底部工具条(添加素材节点 + 智能补全)', () => {
  test('在新建菜单搜索并创建文本节点', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    const toolbar = await screen.findByTestId('production-toolbar')
    expect(within(toolbar).queryByTestId('production-add-text')).not.toBeInTheDocument()
    fireEvent.click(within(toolbar).getByRole('button', { name: '新建生成式卡片' }))
    const menu = (await screen.findByTestId('production-add-imageGen')).parentElement!
    expect(within(menu).queryByText('生成')).not.toBeInTheDocument()
    expect(within(menu).queryByText('编辑')).not.toBeInTheDocument()
    fireEvent.change(await screen.findByLabelText('搜索节点'), { target: { value: '文本' } })
    expect(screen.queryByTestId('production-add-imageGen')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('production-add-text'))
    expect(session.getProductionRoll(roll.id)?.textNodes).toHaveLength(1)
    expect(screen.queryByLabelText('搜索节点')).not.toBeInTheDocument()
  })

  test('添加角色/道具/布景卡片到当前卷并持久化 addedNodeIds', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)
    await screen.findByTestId(`flow-roll-node-${roll.id}`)

    const toolbar = await screen.findByTestId('production-toolbar')
    expect(toolbar).toHaveClass('rounded-2xl', 'bg-background/70', 'backdrop-blur-2xl')
    await chooseProductionAddAction('character')
    // 自动带出的林萧已在画布上,置灰不可重复添加。
    expect(await screen.findByTestId('production-add-option-character:character_001')).toBeDisabled()
    fireEvent.click(screen.getByTestId('production-add-option-character:character_002'))
    expect(await screen.findByTestId('rf-node-character:character_002')).toBeInTheDocument()

    await chooseProductionAddAction('prop')
    fireEvent.click(await screen.findByTestId('production-add-option-prop:prop_001'))
    expect(await screen.findByTestId('rf-node-prop:prop_001')).toBeInTheDocument()

    await chooseProductionAddAction('set')
    fireEvent.click(await screen.findByTestId('production-add-option-set:set_002'))
    expect(await screen.findByTestId('rf-node-set:set_002')).toBeInTheDocument()

    expect(session.getProductionRoll(roll.id)?.addedNodeIds).toEqual([
      'character:character_002',
      'prop:prop_001',
      'set:set_002',
    ])
  })

  test('搜索结果展示大缩略图和简介,无图实体回退类型图标', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    // 不动共享 seed(characters-view 等测试依赖老周无头像),在本地世界补图。
    entityStore.upsertCharacter({
      ...entityStore.getCharacter('character_002')!,
      avatarAssetId: 'asset_avatar_zhou',
      bio: '在码头看了三十年货箱的老门房。',
    })
    entityStore.upsertProp({
      ...entityStore.getProp('prop_001')!,
      imageAssetId: 'asset_prop_watch',
      description: '停在三点十七分的黄铜怀表。',
    })
    entityStore.upsertSet({
      ...entityStore.getSet('set_002')!,
      imageAssetId: 'asset_teahouse',
      description: '雨棚下那扇总也关不严的木门。',
    })
    renderView(session, entityStore)
    await screen.findByTestId(`flow-roll-node-${roll.id}`)

    await chooseProductionAddAction('character')
    const withAvatar = await screen.findByTestId('production-add-option-character:character_002')
    expect(withAvatar.querySelector('img')).toHaveAttribute(
      'src',
      '/api/assets/asset_avatar_zhou',
    )
    expect(withAvatar.querySelector('img')).toHaveClass('size-12', 'object-cover')
    expect(withAvatar).toHaveTextContent('在码头看了三十年货箱的老门房。')
    // 林萧没有头像,回退为角色类型图标。
    const withoutAvatar = screen.getByTestId('production-add-option-character:character_001')
    expect(withoutAvatar.querySelector('img')).toBeNull()
    expect(withoutAvatar.querySelector('svg')).not.toBeNull()

    const picker = screen.getByRole('dialog', { name: '资源管理器' })
    fireEvent.click(within(picker).getByRole('button', { name: '资源管理器' }))
    fireEvent.click(await within(picker).findByTestId('production-add-prop'))
    const withImage = await screen.findByTestId('production-add-option-prop:prop_001')
    expect(withImage.querySelector('img')).toHaveAttribute('src', '/api/assets/asset_prop_watch')
    expect(withImage).toHaveTextContent('停在三点十七分的黄铜怀表。')

    fireEvent.click(within(picker).getByRole('button', { name: '资源管理器' }))
    fireEvent.click(await within(picker).findByTestId('production-add-set'))
    const setWithImage = await screen.findByTestId(
      'production-add-option-set:set_002',
    )
    expect(setWithImage.querySelector('img')).toHaveAttribute(
      'src',
      '/api/assets/asset_teahouse',
    )
    expect(setWithImage).toHaveTextContent('雨棚下那扇总也关不严的木门。')
  })

  test('添加的卡片只属于当前卷,切卷后不再出现', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    renderView(session, entityStore)
    await screen.findByTestId(`flow-roll-node-${rollA.id}`)

    await chooseProductionAddAction('character')
    fireEvent.click(await screen.findByTestId('production-add-option-character:character_002'))
    await screen.findByTestId('rf-node-character:character_002')

    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    await screen.findByTestId(`flow-roll-node-${rollB.id}`)
    expect(screen.queryByTestId('rf-node-character:character_002')).not.toBeInTheDocument()
    expect(session.getProductionRoll(rollB.id)?.addedNodeIds).toBeUndefined()
  })

  test('添加被隐藏的自动卡片会恢复显示', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      hiddenNodeIds: ['character:character_001'],
    })
    renderView(session, entityStore)
    await screen.findByTestId(`flow-roll-node-${roll.id}`)
    expect(screen.queryByTestId('rf-node-character:character_001')).not.toBeInTheDocument()

    await chooseProductionAddAction('character')
    fireEvent.click(await screen.findByTestId('production-add-option-character:character_001'))

    expect(await screen.findByTestId('rf-node-character:character_001')).toBeInTheDocument()
    expect(session.getProductionRoll(roll.id)?.hiddenNodeIds).toEqual([])
  })

  test('实体选择器支持按名字和简介搜索', async () => {
    const { session, entityStore } = makeWorld()
    entityStore.upsertCharacter({
      ...entityStore.getCharacter('character_002')!,
      bio: '在码头看了三十年货箱的老门房。',
    })
    addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    await chooseProductionAddAction('character')
    fireEvent.change(await screen.findByLabelText('搜索角色'), { target: { value: '老周' } })
    expect(screen.getByTestId('production-add-option-character:character_002')).toBeInTheDocument()
    expect(screen.queryByTestId('production-add-option-character:character_001')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('搜索角色'), { target: { value: '三十年' } })
    expect(screen.getByTestId('production-add-option-character:character_002')).toBeInTheDocument()
    expect(screen.queryByTestId('production-add-option-character:character_001')).not.toBeInTheDocument()
  })

})

describe('ProductionView 图片节点', () => {
  const imageNode = (
    id = 'pimage_1',
    over: Partial<ProductionImageNode> = {},
  ): ProductionImageNode => ({
    id: id as ProductionImageNode['id'],
    kind: 'generate',
    prompt: '',
    createdAt: 1,
    updatedAt: 20,
    ...over,
  })

  test('an image node saves and submits the chosen provider model with its reference limit', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_model', {
        prompt: '原提示词',
        referenceAssetIds: ['asset_first', 'asset_second'],
      })],
    })
    const api = fakeImageModelApi()
    renderView(session, entityStore, api)

    const card = await screen.findByTestId('flow-image-node-pimage_model')
    const prompt = within(card).getByRole('textbox', { name: '图片提示词' })
    fireEvent.change(prompt, { target: { value: '编辑中的提示词' } })
    fireEvent.mouseEnter(card)
    const toolbar = within(card).getByTestId('flow-image-node-pimage_model-toolbar')
    const picker = await within(toolbar).findByRole('button', { name: '选择模型' })
    expect(within(card).getByTestId('image-empty-controls-pimage_model')).not.toContainElement(picker)
    expect(picker).toHaveTextContent(/^$/)
    fireEvent.click(picker)
    const menu = await screen.findByRole('menu')
    const primary = within(menu).getByRole('menuitemradio', { name: 'Standard Image' })
    const alternate = within(menu).getByRole('menuitemradio', { name: 'Detailed Image' })
    expect(primary.closest('[data-slot="dropdown-menu-group"]')).toHaveTextContent('Primary Images')
    expect(alternate.closest('[data-slot="dropdown-menu-group"]')).toHaveTextContent('Alternate Images')
    fireEvent.click(alternate)

    const saved = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
    expect(saved.getProductionRoll(roll.id)?.imageNodes?.[0]?.modelSelection).toEqual({
      provider: 'alternate',
      model: 'detail',
    })
    expect(prompt).toHaveValue('编辑中的提示词')
    fireEvent.click(within(card).getByRole('button', { name: '生成图片' }))
    await waitFor(() => expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
      provider: 'alternate',
      model: 'detail',
      prompt: '编辑中的提示词',
      mode: 'image_to_image',
      referenceAssetIds: ['asset_first'],
    }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('制片画布生图卡有图时点击重新生成直接提交', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { prompt: '雨夜霓虹', imageAssetId: 'asset_original' })],
    })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)

    const generate = await screen.findByRole('button', { name: '重新生成图片' })
    await waitFor(() => expect(generate).toBeEnabled())
    fireEvent.click(generate)

    await waitFor(() => expect(api.calls.filter((call) => call.url.endsWith('/image-gen/jobs'))).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({
          prompt: '雨夜霓虹',
          targetAssetType: 'production_image',
          refId: 'pimage_1',
        }),
      }),
    ]))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('共享 SSE 同步制片画布的生图节点、制片分镜卡和布景参考图', async () => {
    const events = mockWorkspaceEvents()
    try {
      const { session, entityStore } = makeWorld()
      const roll = addRoll(session, {
        sceneId: 'scene_001' as SceneId,
        imageNodes: [imageNode('pimage_realtime', { prompt: '新素材', operationId: 'op_realtime' })],
      })
      const shot = upsertProductionShot(session, { rollId: roll.id })
      const set = entityStore.getSet('set_001')!
      let setImage: string | undefined
      vi.spyOn(entityStore, 'refresh').mockImplementation(async () => {
        if (setImage) entityStore.upsertSet({ ...set, imageAssetId: setImage })
      })
      let jobs: ImageGenJobDto[] = []
      const api = fakeApi(() => [], undefined, 3, () => jobs)
      renderView(session, entityStore, { fetchFn: api.fetchFn, realtime: true })
      const image = await screen.findByTestId('flow-image-node-pimage_realtime')
      const shotCard = await screen.findByTestId(`flow-shot-${shot.id}`)
      const setCard = await screen.findByTestId('production-entity-card-set_001')
      act(() => events.open())
      const queued: ImageGenJobDto = {
        id: 'image_realtime', dramaId: 'ws', provider: 'fake', model: null, status: 'queued',
        request: {
          prompt: '新素材', mode: 'text_to_image', size: { width: 1024, height: 1024 },
          targetAssetType: 'production_image', referenceAssetIds: [], n: 1, options: {},
          binding: {
            entity: 'productionImage', entityId: 'pimage_realtime', rollId: roll.id,
            sceneId: 'scene_001', expectedOperationId: 'op_realtime',
          },
        },
        assetIds: null, error: null, createdAt: 5, updatedAt: 5,
      }
      const queuedShot: ImageGenJobDto = {
        ...queued, id: 'shot_realtime',
        request: {
          ...queued.request, targetAssetType: 'production_shot', refId: shot.id,
          binding: { entity: 'productionShot', entityId: shot.id, sceneId: 'scene_001' },
        },
      }
      const queuedSet: ImageGenJobDto = {
        ...queued, id: 'set_realtime',
        request: {
          ...queued.request, targetAssetType: 'set_image',
          binding: { entity: 'set', entityId: set.id, field: 'imageAssetId' },
        },
      }
      jobs = [queued, queuedShot, queuedSet]
      act(() => events.emit('imageJobs'))
      expect(await within(image).findByText('排队中')).toBeInTheDocument()
      const nodeMedia = within(within(image).getByTestId('image-card-frame-pimage_realtime'))
      const shotMedia = within(within(shotCard).getByTestId(`flow-shot-image-${shot.id}`))
      const setMedia = within(within(setCard).getByTestId('production-entity-media-set_001'))
      expect(shotMedia.queryByTestId('media-busy')).not.toBeInTheDocument()
      for (const media of [nodeMedia, setMedia]) {
        expect(media.getByTestId('media-busy')).toHaveAttribute('data-busy', 'true')
        expect(media.getByTestId('media-busy').querySelector('canvas')).not.toBeNull()
      }
      jobs = jobs.map((job) => ({ ...job, status: 'running', updatedAt: 6 }))
      act(() => events.emit('imageJobs'))
      expect(await within(image).findAllByText('生成中')).not.toHaveLength(0)
      expect(within(shotCard).queryByText('生成中')).not.toBeInTheDocument()

      setImage = 'asset_set_live'
      act(() => events.emit('sets'))
      expect(await within(setCard).findByRole('img', { name: '布景「旧货码头」堪景图' })).toHaveAttribute('src', '/api/assets/asset_set_live')

      // Reconnect retrieves completions which happened without a delivered frame.
      act(() => events.disconnect())
      jobs = [
        { ...queued, status: 'succeeded', assetIds: ['asset_node_live'], updatedAt: 7 },
        { ...queuedShot, status: 'succeeded', assetIds: ['asset_shot_live'], updatedAt: 7 },
        { ...queuedSet, status: 'succeeded', assetIds: ['asset_set_live'], updatedAt: 7 },
      ]
      act(() => events.open())
      expect(await within(image).findByRole('img', { name: '图片节点参考图' })).toHaveAttribute('src', '/api/assets/asset_node_live')
      expect(await within(shotCard).findByRole('img', { name: '镜头 1 的配图' })).toHaveAttribute('src', '/api/assets/asset_shot_live')
      for (const media of [nodeMedia, setMedia]) {
        expect(media.getByTestId('media-busy')).toHaveAttribute('data-busy', 'false')
      }
      expect(api.calls.every((call) => call.body === undefined)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('创建、拖动、切卷隔离与移除只修改当前卷', async () => {
    const { session, entityStore } = makeWorld()
    const rollA = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 0 })
    const rollB = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    renderView(session, entityStore)

    await chooseProductionAddAction('imageGen')
    const nodeId = session.getProductionRoll(rollA.id)?.imageNodes?.[0]?.id
    expect(nodeId).toBeDefined()
    expect(session.getProductionRoll(rollA.id)?.imageNodes?.[0]?.kind).toBe('generate')
    expect(session.getProductionRoll(rollA.id)?.imageNodes?.[0]?.name).toBe('生成图 1')
    expect(session.getProductionRoll(rollB.id)?.imageNodes).toBeUndefined()
    expect(await screen.findByTestId(`rf-node-image:${nodeId}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`rf-edge-image:${nodeId}->shoot`)).not.toBeInTheDocument()
    expect(screen.queryByTestId(`image-upload-input-${nodeId}`)).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId(`rf-drag-stop-image:${nodeId}`))
    expect(session.getProductionRoll(rollA.id)?.nodePositions?.[`image:${nodeId}`]).toEqual({ x: 460, y: 140 })

    fireEvent.click(screen.getByTestId(`roll-select-${rollB.id}`))
    expect(screen.queryByTestId(`rf-node-image:${nodeId}`)).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`roll-select-${rollA.id}`))
    expect(await screen.findByTestId(`rf-node-image:${nodeId}`)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId(`rf-select-image:${nodeId}`))
    fireEvent.click(await screen.findByRole('button', { name: '从当前胶片移除' }))
    expect(session.getProductionRoll(rollA.id)?.imageNodes).toEqual([])
    expect(session.getProductionRoll(rollA.id)?.nodePositions?.[`image:${nodeId}`]).toBeUndefined()
    expect(screen.queryByTestId(`rf-node-image:${nodeId}`)).not.toBeInTheDocument()
  })

  test('工具栏分开创建生图卡片,上传按钮选图后才创建带图卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const upload = vi.fn(async () => ({ assetId: 'asset_toolbar_upload' }))
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    const toolbar = await screen.findByTestId('production-toolbar')
    await chooseProductionAddAction('imageGen')
    await chooseProductionAddAction('upload-image')
    expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(1)

    const file = new File(['toolbar-upload'], 'toolbar-upload.png', { type: 'image/png' })
    fireEvent.change(within(toolbar).getByTestId('production-upload-media-input'), {
      target: { files: [file] },
    })
    await waitFor(() => expect(upload).toHaveBeenCalledWith(file, 'production_image'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(2),
    )

    const [generateNode, uploadNode] = session.getProductionRoll(roll.id)?.imageNodes ?? []
    expect(generateNode?.kind).toBe('generate')
    expect(generateNode?.name).toBe('生成图 1')
    expect(uploadNode?.kind).toBe('upload')
    expect(uploadNode?.name).toBe('上传图 1')
    expect(uploadNode?.imageAssetId).toBe('asset_toolbar_upload')

    const generateCard = await screen.findByTestId(`flow-image-node-${generateNode!.id}`)
    expect(within(generateCard).getByTestId(`image-kind-icon-${generateNode!.id}`)).toHaveAttribute(
      'data-image-kind',
      'generate',
    )
    expect(within(generateCard).getByTestId(`image-kind-icon-${generateNode!.id}`)).toHaveAttribute(
      'data-image-icon',
      'image',
    )
    expect(within(generateCard).getByTestId(`image-empty-prompt-${generateNode!.id}`)).toBeInTheDocument()
    expect(within(generateCard).queryByTestId(`image-upload-input-${generateNode!.id}`)).not.toBeInTheDocument()
    expect(within(generateCard).queryByTestId(`image-reference-picker-${generateNode!.id}`)).not.toBeInTheDocument()

    const uploadCard = await screen.findByTestId(`flow-image-node-${uploadNode!.id}`)
    expect(within(uploadCard).getByTestId(`image-kind-icon-${uploadNode!.id}`)).toHaveAttribute(
      'data-image-kind',
      'upload',
    )
    expect(within(uploadCard).getByTestId(`image-kind-icon-${uploadNode!.id}`)).toHaveAttribute(
      'data-image-icon',
      'image',
    )
    expect(within(uploadCard).getByRole('img', { name: '图片节点参考图' })).toHaveAttribute(
      'src',
      '/api/assets/asset_toolbar_upload',
    )
    expect(within(uploadCard).getByTestId(`image-upload-input-${uploadNode!.id}`)).toBeInTheDocument()
    expect(within(uploadCard).queryByTestId(`image-upload-surface-${uploadNode!.id}`)).not.toBeInTheDocument()
    expect(within(uploadCard).queryByTestId(`image-upload-trigger-${uploadNode!.id}`)).not.toBeInTheDocument()
    expect(within(uploadCard).queryByTestId(`image-empty-prompt-${uploadNode!.id}`)).not.toBeInTheDocument()
    expect(within(uploadCard).queryByRole('button', { name: '生成图片' })).not.toBeInTheDocument()
    expect(within(uploadCard).queryByRole('button', { name: '图片生成画幅' })).not.toBeInTheDocument()
  })

  test.each(['upload', 'generate'] as const)('编辑 %s 图片会新建可连线的合成卡并保留原图', async (kind) => {
    const { session, entityStore } = makeWorld()
    const upload = vi.fn(async () => ({ assetId: 'asset_composite' }))
    const source = imageNode('pimage_source', {
      kind,
      name: '原图',
      imageAssetId: 'asset_source',
      imageVersionAssetIds: ['asset_original', 'asset_source'],
      editor: {
        version: 1,
        width: 100,
        height: 100,
        sourceAssetId: 'asset_original',
        layers: [],
      },
    })
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [source],
    })
    const shot = upsertProductionShot(session, { rollId: roll.id })
    const originalImage = window.Image
    class MockImage {
      naturalWidth = 1200
      naturalHeight = 800
      crossOrigin = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', MockImage)
    try {
      renderView(session, entityStore, {
        fetchFn: fakeApi(() => []).fetchFn,
        upload,
      })

      const card = await screen.findByTestId('flow-image-node-pimage_source')
      fireEvent.mouseEnter(card)
      fireEvent.click(within(card).getByTestId('image-edit-pimage_source'))

      const editor = await screen.findByTestId('production-image-editor')
      fireEvent.click(within(editor).getByTestId('image-editor-add-text'))
      const inlineText = await within(editor).findByTestId('image-editor-inline-text')
      await waitFor(() => expect(inlineText).toHaveFocus())
      fireEvent.change(inlineText, { target: { value: '合成标题' } })
      expect(
        within(editor).queryByTestId('production-image-editor-save'),
      ).not.toBeInTheDocument()
      fireEvent.click(within(editor).getByTestId('production-image-editor-close'))

      await waitFor(() =>
        expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(2),
      )
      expect(upload).toHaveBeenCalledWith(expect.any(Blob), 'production_image')

      const [unchangedSource, composite] = session.getProductionRoll(roll.id)?.imageNodes ?? []
      expect(unchangedSource).toEqual(source)
      expect(composite).toMatchObject({
        kind: 'composite',
        imageAssetId: 'asset_composite',
        name: '编辑图 1',
        referenceNodeIds: [`image:${source.id}`],
      })
      expect(composite?.imageVersionAssetIds).toBeUndefined()
      expect(composite?.editor?.sourceAssetId).toBe('asset_source')
      expect(composite?.editor?.layers).toHaveLength(2)
      expect(composite?.editor?.layers[1]).toMatchObject({
        type: 'text',
        text: '合成标题',
      })

      const compositeCard = await screen.findByTestId(`flow-image-node-${composite!.id}`)
      expect(within(compositeCard).getByTestId(`image-kind-icon-${composite!.id}`)).toHaveAttribute(
        'data-image-kind',
        'composite',
      )
      expect(within(compositeCard).getByTestId(`image-kind-icon-${composite!.id}`)).toHaveAttribute(
        'data-image-icon',
        'stack',
      )
      expect(
        await screen.findByTestId(
          `rf-edge-image:${source.id}->image:${composite!.id}:image`,
        ),
      ).toBeInTheDocument()

      const { onConnect, isValidConnection } = xyflowMocks.connectionHandlers.mock.lastCall![0]
      const connection = {
        source: `image:${composite!.id}`,
        target: 'roll',
        targetHandle: `image:shot:${shot.id}`,
      }
      expect(isValidConnection(connection)).toBe(true)
      act(() => onConnect(connection))
      expect(session.getProductionShot(shot.id)).toMatchObject({
        referenceFrameNodeIds: [composite!.id],
      })
    } finally {
      vi.stubGlobal('Image', originalImage)
    }
  })

  test('合成卡自动保存到原节点且不新增图片版本', async () => {
    const { session, entityStore } = makeWorld()
    const upload = vi.fn(async () => ({ assetId: 'asset_composite_v2' }))
    const composite = imageNode('pimage_composite', {
      name: '合成 1',
      kind: 'composite',
      imageAssetId: 'asset_composite_v1',
      imageVersionAssetIds: ['asset_composite_old', 'asset_composite_v1'],
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_source',
            type: 'image',
            assetId: 'asset_source',
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
        ],
      },
    })
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload,
    })

    const card = await screen.findByTestId('flow-image-node-pimage_composite')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_composite'))
    const editor = await screen.findByTestId('production-image-editor')
    const frame = await within(editor).findByTestId('image-editor-frame-properties')
    const width = within(frame).getByRole('textbox', { name: '画布宽度' })
    expect(within(frame).getByRole('slider', { name: '画布宽度' })).toBeInTheDocument()
    fireEvent.change(width, { target: { value: '900' } })
    fireEvent.blur(width)
    fireEvent.click(within(editor).getByTestId('image-editor-add-text'))
    const inlineText = await within(editor).findByTestId('image-editor-inline-text')
    fireEvent.change(inlineText, { target: { value: '新版本标题' } })

    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe(
        'asset_composite_v2',
      ),
      { timeout: 2500 },
    )
    const nodes = session.getProductionRoll(roll.id)?.imageNodes ?? []
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.editor).toMatchObject({ width: 900, height: 600 })
    expect(nodes[0]?.imageVersionAssetIds).toEqual([
      'asset_composite_old',
      'asset_composite_v1',
    ])
    expect(within(card).queryByTestId('image-version-strip-pimage_composite')).not.toBeInTheDocument()
    expect(within(card).queryByTestId('image-prompt-surface-pimage_composite')).not.toBeInTheDocument()
    expect(upload).toHaveBeenCalledWith(expect.any(Blob), 'production_image')
  })

  test('图片编辑器撤销、重做和分支编辑会更新画布与保存结果', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_history', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: { version: 1, width: 1200, height: 800, sourceAssetId: 'asset_source', layers: [] },
    })
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId, imageNodes: [composite] })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_history' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_history')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_history'))
    const editor = await screen.findByTestId('production-image-editor')
    const frame = within(editor).getByTestId('image-editor-frame-properties')
    const width = within(frame).getByRole('textbox', { name: '画布宽度' })
    const slider = within(frame).getByRole('slider', { name: '画布宽度' })
    expect(editor).toHaveClass('bg-neutral-950')
    expect(
      within(editor).getByTestId('image-editor-layers-panel'),
    ).toHaveClass('h-full')
    expect(
      screen
        .getByTestId('konva-stage')
        .querySelector('[data-konva-group="image-editor-frame-content"]'),
    ).not.toHaveAttribute('data-clip-width')
    const stage = screen.getByTestId('konva-stage')
    const frameBackground = stage.querySelector(
      '[data-konva-group="image-editor-frame-background"]',
    )
    const frameBoundary = stage.querySelector(
      '[data-konva-group="image-editor-frame-boundary"]',
    )
    const frameContent = stage.querySelector(
      '[data-konva-group="image-editor-frame-content"]',
    )
    expect(frameBackground?.compareDocumentPosition(frameBoundary!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(frameBoundary?.compareDocumentPosition(frameContent!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(
      within(editor).queryByTestId('production-image-editor-save-state'),
    ).not.toBeInTheDocument()
    const close = within(editor).getByTestId('production-image-editor-close')
    expect(close).toHaveAttribute('aria-keyshortcuts', 'Escape')
    expect(close).toHaveTextContent('Esc')
    expect(close).toHaveClass('rounded-full', 'backdrop-blur-xl')
    expect(close.parentElement).toHaveClass(
      'absolute',
      'left-1/2',
      '-translate-x-1/2',
    )
    expect(within(editor).getByTestId('image-editor-toolbar')).toHaveClass(
      'rounded-2xl',
      'border-border/70',
      'bg-background/95',
      'shadow-lg',
    )
    expect(within(editor).queryByTestId('image-editor-undo')).not.toBeInTheDocument()
    expect(within(editor).queryByTestId('image-editor-redo')).not.toBeInTheDocument()

    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: '1000' } })
    fireEvent.change(slider, { target: { value: '900' } })
    fireEvent.pointerUp(slider)
    expect(width).toHaveValue('900')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    expect(width).toHaveValue('1200')
    fireEvent.keyDown(editor, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(width).toHaveValue('900')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    expect(width).toHaveValue('1200')
    fireEvent.keyDown(editor, { key: 'y', ctrlKey: true })
    expect(width).toHaveValue('900')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    fireEvent.keyDown(editor, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(width).toHaveValue('900')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })

    fireEvent.change(width, { target: { value: '600' } })
    fireEvent.blur(width)
    fireEvent.keyDown(editor, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(width).toHaveValue('600')
    fireEvent.click(within(editor).getByTestId('production-image-editor-close'))
    await waitFor(() => expect(screen.queryByTestId('production-image-editor')).not.toBeInTheDocument())
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.editor?.width).toBe(600)
  })

  test('分层图片编辑器只在键盘退出后恢复按钮焦点', async () => {
    const user = userEvent.setup()
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_focus', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: { version: 1, width: 1200, height: 800, sourceAssetId: 'asset_source', layers: [] },
    })
    addRoll(session, { sceneId: 'scene_001' as SceneId, imageNodes: [composite] })
    renderView(session, entityStore, fakeApi(() => []))
    const card = await screen.findByTestId('flow-image-node-pimage_focus')
    fireEvent.click(screen.getByTestId('rf-select-image:pimage_focus'))
    const trigger = within(card).getByTestId('image-edit-pimage_focus')

    await user.click(trigger)
    const editor = await screen.findByTestId('production-image-editor')
    await user.click(within(editor).getByTestId('production-image-editor-close'))
    await waitFor(() => expect(editor).not.toBeInTheDocument())
    expect(trigger).not.toHaveFocus()

    act(() => trigger.focus())
    await user.keyboard('{Enter}')
    const keyboardEditor = await screen.findByTestId('production-image-editor')
    await waitFor(() => expect(keyboardEditor).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(keyboardEditor).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  test('图片编辑器支持比例缩放与 Shift+1 适应画布', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_zoom', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: { version: 1, width: 1200, height: 800, sourceAssetId: 'asset_source', layers: [] },
    })
    addRoll(session, { sceneId: 'scene_001' as SceneId, imageNodes: [composite] })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_zoom' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_zoom')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_zoom'))
    const editor = await screen.findByTestId('production-image-editor')
    const zoom = within(editor).getByTestId('image-editor-zoom')
    const zoomIn = within(editor).getByTestId('image-editor-zoom-in')
    const zoomOut = within(editor).getByTestId('image-editor-zoom-out')
    const fit = within(editor).getByTestId('image-editor-zoom-fit')
    expect(within(editor).getByTestId('image-editor-zoom-controls')).toHaveClass(
      'border-border/70',
      'bg-background/95',
      'shadow-lg',
    )
    const initialLabel = zoom.textContent?.match(/\d+%/)?.[0]
    expect(initialLabel).toBeTruthy()
    expect(fit).toHaveAttribute('aria-pressed', 'true')

    const initialPercent = Number(initialLabel!.slice(0, -1))
    const step = initialPercent < 25 ? 5 : initialPercent < 100 ? 10 : 25
    fireEvent.click(zoomIn)
    expect(zoom).toHaveTextContent(`${initialPercent + step}%`)
    expect(fit).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(zoomOut)
    expect(zoom).toHaveTextContent(initialLabel!)

    fireEvent.click(zoom)
    fireEvent.click(await screen.findByRole('menuitem', { name: '缩放到 50%' }))
    expect(zoom).toHaveTextContent('50%')
    expect(fit).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(fit)
    expect(zoom).toHaveTextContent(initialLabel!)
    expect(fit).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(zoom)
    fireEvent.click(await screen.findByRole('menuitem', { name: '缩放到 200%' }))
    expect(zoom).toHaveTextContent('200%')
    fireEvent.keyDown(zoom, { key: '!', code: 'Digit1', shiftKey: true })
    await waitFor(() => expect(zoom).toHaveTextContent(initialLabel!))
    expect(fit).toHaveAttribute('aria-pressed', 'true')
  })

  test('图片编辑器自动保存进行中撤销后会保存撤销后的状态', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_pending_undo', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: { version: 1, width: 1200, height: 800, sourceAssetId: 'asset_source', layers: [] },
    })
    let finishUpload!: (value: { assetId: string }) => void
    const pendingUpload = new Promise<{ assetId: string }>((resolve) => { finishUpload = resolve })
    const upload = vi.fn(async () => ({ assetId: 'asset_undone' }))
      .mockReturnValueOnce(pendingUpload)
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId, imageNodes: [composite] })
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    const card = await screen.findByTestId('flow-image-node-pimage_pending_undo')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_pending_undo'))
    const editor = await screen.findByTestId('production-image-editor')
    const width = within(editor).getByRole('textbox', { name: '画布宽度' })
    fireEvent.change(width, { target: { value: '900' } })
    fireEvent.blur(width)
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1), { timeout: 2500 })

    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    expect(width).toHaveValue('1200')
    await act(async () => finishUpload({ assetId: 'asset_pending' }))
    await waitFor(() => expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]).toMatchObject({
      id: composite.id,
      imageAssetId: 'asset_undone',
      editor: { width: 1200, height: 800 },
    }), { timeout: 2500 })
    expect(upload).toHaveBeenCalledTimes(2)
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageVersionAssetIds).toBeUndefined()
  })

  test('图层列表显示缩略图和常驻操作按钮', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_layer_rows', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_image',
            type: 'image',
            assetId: 'asset_source',
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
          {
            id: 'piedlayer_text',
            type: 'text',
            text: 'SHOT ONE',
            x: 80,
            y: 80,
            width: 320,
            fontSize: 48,
            color: '#ffffff',
            rotation: 0,
            opacity: 1,
          },
          {
            id: 'piedlayer_brush',
            type: 'brush',
            strokes: [{
              color: '#ff5a3c',
              width: 12,
              points: [{ x: 100, y: 100 }, { x: 220, y: 180 }],
            }],
            opacity: 1,
          },
        ],
      },
    })
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_unused' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_layer_rows')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_layer_rows'))
    const editor = await screen.findByTestId('production-image-editor')
    const layersPanel = within(editor).getByTestId('image-editor-layers-panel')
    expect(within(layersPanel).getByText('图层').parentElement?.querySelector('svg'))
      .not.toBeNull()
    expect(
      within(layersPanel).queryByRole('button', { name: 'Frame · 画布' }),
    ).not.toBeInTheDocument()

    const imageRow = within(editor).getByTestId('image-editor-layer-piedlayer_image')
    const textRow = within(editor).getByTestId('image-editor-layer-piedlayer_text')
    const brushRow = within(editor).getByTestId('image-editor-layer-piedlayer_brush')
    expect(
      within(imageRow).getByTestId('image-editor-layer-thumbnail-piedlayer_image')
        .querySelector('img'),
    ).toBeInTheDocument()
    expect(
      within(textRow).getByTestId('image-editor-layer-thumbnail-piedlayer_text'),
    ).toHaveTextContent('SHOT ONE')
    expect(
      within(textRow).getByTestId('image-editor-layer-thumbnail-piedlayer_text'),
    ).toHaveClass('bg-neutral-900')
    expect(
      within(brushRow).getByTestId('image-editor-layer-thumbnail-piedlayer_brush')
        .querySelector('polyline'),
    ).toHaveAttribute('stroke', '#ff5a3c')

    for (const layerId of ['piedlayer_image', 'piedlayer_text', 'piedlayer_brush']) {
      const row = within(editor).getByTestId(`image-editor-layer-${layerId}`)
      expect(
        within(row).getByTestId(`image-editor-layer-visibility-${layerId}`),
      ).toBeInTheDocument()
      expect(
        within(row).getByTestId(`image-editor-layer-actions-${layerId}`),
      ).toBeInTheDocument()
      expect(
        within(row).getByTestId(`image-editor-layer-drag-${layerId}`),
      ).toBeInTheDocument()
    }
  })

  test('图片编辑器工具栏提供形状与矢量，不再提供涂抹', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_shape_tools', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_source',
            type: 'image',
            assetId: 'asset_source',
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
        ],
      },
    })
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_unused' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_shape_tools')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_shape_tools'))
    const editor = await screen.findByTestId('production-image-editor')
    const toolbar = within(editor).getByTestId('image-editor-toolbar')

    expect(within(toolbar).queryByTestId('image-editor-draw')).not.toBeInTheDocument()
    expect(within(toolbar).getByTestId('image-editor-vector')).toBeInTheDocument()
    fireEvent.click(within(toolbar).getByTestId('image-editor-add-shape'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '矩形' }))

    const layersPanel = within(editor).getByTestId('image-editor-layers-panel')
    const shapeLabel = await within(layersPanel).findByText('形状 1')
    const shapeRow = shapeLabel.closest('[data-testid^="image-editor-layer-"]')
    expect(shapeRow).not.toBeNull()
    expect(shapeRow?.querySelector('svg rect')).toBeInTheDocument()
    expect(within(editor).getByText('填充')).toBeInTheDocument()
  })

  test('Frame 比例使用工具栏式下拉选择，并可上传本地图片', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_frame_ratio', {
      name: '比例样片',
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_source',
            type: 'image',
            assetId: 'asset_source',
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
        ],
      },
    })
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    const upload = vi.fn(async () => ({ assetId: 'asset_uploaded' }))
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload,
    })

    const card = await screen.findByTestId('flow-image-node-pimage_frame_ratio')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_frame_ratio'))
    const editor = await screen.findByTestId('production-image-editor')
    const frame = within(editor).getByTestId('image-editor-frame-properties')
    const layersPanel = within(editor).getByTestId('image-editor-layers-panel')
    const toolbar = within(editor).getByTestId('image-editor-toolbar')
    expect(within(layersPanel).queryByRole('button', { name: '添加图片' })).toBeNull()
    expect(within(toolbar).getByRole('button', { name: '添加图片' })).toHaveAttribute(
      'data-testid',
      'image-editor-add-image',
    )
    const ratioTrigger = within(frame).getByRole('button', { name: '宽高比' })
    expect(ratioTrigger).toHaveClass('h-7', 'rounded-lg', 'border', 'border-transparent')
    expect(frame.querySelector('select[aria-label="宽高比"]')).toBeNull()

    fireEvent.click(ratioTrigger)
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '16:9' }))
    await waitFor(() =>
      expect(within(frame).getByRole('textbox', { name: '画布宽度' })).toHaveValue('1422'),
    )

    fireEvent.click(within(editor).getByRole('button', { name: '添加图片' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '选择资源' }))
    const resources = await screen.findByRole('dialog', { name: '项目图片' })
    expect(within(resources).getByRole('button', { name: '比例样片' })).toBeEnabled()
    expect(within(resources).queryByLabelText('选择本地图片')).not.toBeInTheDocument()
    fireEvent.keyDown(resources, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '项目图片' })).not.toBeInTheDocument())

    fireEvent.click(within(editor).getByRole('button', { name: '添加图片' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '直接上传附件' }))
    expect(screen.queryByRole('dialog', { name: '项目图片' })).not.toBeInTheDocument()
    const file = new File(['image'], 'local-reference.png', { type: 'image/png' })
    fireEvent.change(within(editor).getByLabelText('选择本地图片', { selector: 'input' }), {
      target: { files: [file] },
    })
    await waitFor(() =>
      expect(upload).toHaveBeenCalledWith(file, 'production_image'),
    )
  })

  test('图片编辑器添加文字后聚焦画布文本，Delete 只删除选中元素', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_delete_layer', {
      name: '可编辑合成',
      kind: 'composite',
      imageAssetId: 'asset_composite',
      imageVersionAssetIds: ['asset_composite'],
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_source',
            type: 'image',
            assetId: 'asset_source',
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
        ],
      },
    })
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_unused' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_delete_layer')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_delete_layer'))
    const editor = await screen.findByTestId('production-image-editor')
    fireEvent.click(within(editor).getByTestId('image-editor-add-text'))
    const inlineText = await within(editor).findByTestId('image-editor-inline-text')
    await waitFor(() => expect(inlineText).toHaveFocus())

    const properties = within(editor).getByTestId('image-editor-layer-properties')
    expect(properties.querySelector('select')).toBeNull()
    const fontFamily = within(properties).getByRole('button', { name: '字体' })
    expect(fontFamily).toHaveClass('h-7', 'rounded-lg', 'border', 'border-transparent')
    const positionY = within(properties).getByRole('textbox', { name: 'Y' })
    const originalY = (positionY as HTMLInputElement).value
    fireEvent.keyDown(fontFamily, { key: 'ArrowDown' })
    const fontOption = await screen.findByRole('menuitemradio', { name: 'Georgia' })
    fireEvent.click(fontOption)
    expect(fontFamily).toHaveTextContent('Georgia')
    expect(positionY).toHaveValue(originalY)

    for (const [label, option] of [
      ['字重', '半粗'],
      ['文字水平对齐', '右对齐'],
      ['文字垂直对齐', '垂直居中'],
    ] as const) {
      const trigger = within(properties).getByRole('button', { name: label })
      fireEvent.click(trigger)
      fireEvent.click(await screen.findByRole('menuitemradio', { name: option }))
      expect(trigger).toHaveTextContent(option)
    }

    const sourceLayer = within(editor).getByTestId(
      'image-editor-layer-piedlayer_source',
    )
    fireEvent.click(within(sourceLayer).getByText('原图'))
    fireEvent.keyDown(window, { key: 'Delete' })

    await waitFor(() =>
      expect(
        within(editor).queryByTestId('image-editor-layer-piedlayer_source'),
      ).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId('production-image-editor')).toBeInTheDocument()
  })

  test('图片编辑器空白处回到 Frame，图层数值支持填写与滑动', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_frame_panel', {
      name: '可编辑合成',
      kind: 'composite',
      imageAssetId: 'asset_composite',
      imageVersionAssetIds: ['asset_composite'],
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_source',
            type: 'image',
            assetId: 'asset_source',
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
        ],
      },
    })
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_frame_panel' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_frame_panel')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_frame_panel'))
    const editor = await screen.findByTestId('production-image-editor')
    expect(
      within(editor).getByTestId('image-editor-frame-properties'),
    ).toBeInTheDocument()

    fireEvent.click(within(editor).getByRole('button', { name: '原图' }))
    expect(
      within(editor).getByTestId('image-editor-layer-properties'),
    ).toBeInTheDocument()
    const widthSlider = within(editor).getByRole('slider', { name: '宽' })
    const widthInput = within(editor).getByRole('textbox', { name: '宽' })
    expect(widthInput.parentElement).toHaveClass('rounded-lg')
    fireEvent.change(widthSlider, { target: { value: '720' } })
    expect(widthInput).toHaveValue('720')
    expect(within(editor).getByRole('textbox', { name: '高' })).toHaveValue('480')

    fireEvent.change(widthInput, { target: { value: '900' } })
    fireEvent.blur(widthInput)
    expect(
      within(editor).getByRole('slider', { name: '宽' }),
    ).toHaveValue('900')

    const properties = within(editor).getByTestId('image-editor-layer-properties')
    expect(properties.querySelector('select')).toBeNull()
    for (const [label, option] of [['混合模式', '正片叠底'], ['滤镜', '黑白']] as const) {
      const trigger = within(properties).getByRole('button', { name: label })
      fireEvent.click(trigger)
      fireEvent.click(await screen.findByRole('menuitemradio', { name: option }))
      expect(trigger).toHaveTextContent(option)
    }
    const flipHorizontal = within(properties).getByRole('button', { name: '水平翻转' })
    const rotation = within(properties).getByRole('textbox', { name: '旋转' })
    expect(flipHorizontal.querySelector('svg')).not.toBeNull()
    expect(flipHorizontal.closest('[role="group"]')).toContainElement(rotation)
    fireEvent.click(flipHorizontal)
    expect(flipHorizontal).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(properties).getByRole('button', { name: '顺时针旋转 90°' }))
    expect(rotation).toHaveValue('90')
    const alignLeft = within(properties).getByRole('button', { name: '左对齐' })
    expect(alignLeft.querySelector('svg')).not.toBeNull()
    const positionX = within(properties).getByRole('textbox', { name: 'X' })
    fireEvent.change(positionX, { target: { value: '100' } })
    fireEvent.blur(positionX)
    expect(positionX).toHaveValue('100')
    fireEvent.click(alignLeft)
    expect(positionX).toHaveValue('0')

    const canvas = screen.getByTestId('konva-stage').querySelector('canvas')
    if (!canvas) throw new Error('expected canvas')
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { clientX: 220, clientY: 180 })
    const marquee = await within(editor).findByTestId('image-editor-marquee')
    expect(marquee).toHaveClass('image-editor-marquee')
    fireEvent.pointerUp(canvas, { clientX: 220, clientY: 180 })
    expect(within(editor).queryByTestId('image-editor-marquee')).not.toBeInTheDocument()
    const frame = within(editor).getByTestId('image-editor-frame-properties')
    const workspace = within(editor).getByTestId('production-image-editor-canvas')
    expect(workspace).toHaveClass('absolute', 'inset-0')
    const transparency = within(frame).getByRole('button', { name: '透明背景' })
    expect(transparency).toHaveClass('size-6')
    fireEvent.click(transparency)
    expect(transparency).toHaveAttribute('aria-pressed', 'true')
    expect(within(frame).getByTestId('image-editor-frame-background-value')).toHaveValue('透明背景')
    const checkerboard = within(workspace).getByTestId('image-editor-frame-checkerboard')
    expect(checkerboard).toHaveClass('z-0')
    expect(checkerboard.nextElementSibling).toHaveClass('z-10')
    fireEvent.click(transparency)
    expect(transparency).toHaveAttribute('aria-pressed', 'false')
    expect(within(workspace).queryByTestId('image-editor-frame-checkerboard')).not.toBeInTheDocument()
    expect(frame.querySelector('input[type="color"]')).toBeNull()
    const colorTrigger = within(frame).getByTestId('image-editor-frame-background-color')
    expect(colorTrigger).toHaveClass('size-6', 'rounded-md')
    expect(colorTrigger.querySelector('[data-color]')).toHaveClass('size-full', 'rounded-[4px]')
    expect(colorTrigger.querySelector('[data-color]')).toHaveAttribute('data-color', '#ffffff')
    const colorValue = within(frame).getByTestId('image-editor-frame-background-value')
    expect(colorValue).toHaveAttribute('readonly')
    expect(colorValue).toHaveValue('#FFFFFF')
    fireEvent.click(colorTrigger)
    const picker = await screen.findByTestId('image-editor-frame-background-color-popover')
    const hex = within(picker).getByRole('textbox', { name: 'Hex 颜色' })
    fireEvent.change(hex, { target: { value: '3366FF' } })
    expect(colorTrigger.querySelector('[data-color]')).toHaveAttribute('data-color', '#3366ff')
    expect(colorValue).toHaveValue('#3366FF')
    fireEvent.click(colorTrigger)

    fireEvent.click(within(editor).getByTestId('production-image-editor-close'))
    await waitFor(() =>
      expect(
        screen.queryByTestId('production-image-editor'),
      ).not.toBeInTheDocument(),
    )
  })

  test('图片编辑器支持 Shift 多选图层并按整体边界对齐', async () => {
    const { session, entityStore } = makeWorld()
    const composite = imageNode('pimage_multi_align', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: {
        version: 1,
        width: 1200,
        height: 800,
        sourceAssetId: 'asset_source',
        layers: [
          {
            id: 'piedlayer_multi_image',
            type: 'image',
            name: '底图',
            assetId: 'asset_source',
            x: 100,
            y: 0,
            width: 1000,
            height: 800,
            rotation: 0,
            opacity: 1,
          },
          {
            id: 'piedlayer_multi_text',
            type: 'text',
            name: '标题',
            text: 'TITLE',
            x: 200,
            y: 100,
            width: 320,
            fontSize: 48,
            color: '#ffffff',
            rotation: 0,
            opacity: 1,
          },
        ],
      },
    })
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [composite],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_multi_align' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_multi_align')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_multi_align'))
    const editor = await screen.findByTestId('production-image-editor')
    const layersPanel = within(editor).getByTestId('image-editor-layers-panel')
    const imageRow = within(editor).getByTestId('image-editor-layer-piedlayer_multi_image')
    const textRow = within(editor).getByTestId('image-editor-layer-piedlayer_multi_text')
    fireEvent.click(within(imageRow).getByText('底图'))
    fireEvent.click(within(textRow).getByText('标题'), { shiftKey: true })

    const properties = await within(editor).findByTestId(
      'image-editor-multi-selection-properties',
    )
    expect(properties).toHaveTextContent('2')
    fireEvent.click(within(properties).getByRole('button', { name: '左对齐' }))

    const canvas = within(editor).getByTestId('konva-stage').querySelector('canvas')
    if (!canvas) throw new Error('expected canvas')
    fireEvent.pointerDown(canvas, { clientX: 20, clientY: 20, button: 0, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 20, clientY: 20, button: 0, pointerId: 1 })
    await waitFor(() =>
      expect(
        within(editor).getByTestId('image-editor-frame-properties'),
      ).toBeInTheDocument(),
    )
    fireEvent.click(within(textRow).getByText('标题'))
    expect(within(editor).getByRole('textbox', { name: 'X' })).toHaveValue('100')
  })

  test('图片编辑器整体缩放并旋转所选图层，每次手势只记录一次撤销', async () => {
    const { session, entityStore } = makeWorld()
    const layers = [
      { id: 'title', type: 'text' as const, text: 'Title', name: '标题',
        x: 100, y: 100, width: 80, fontSize: 20, letterSpacing: 2,
        color: '#ffffff', rotation: 0, opacity: 1 },
      { id: 'shape', type: 'shape' as const, shape: 'rectangle' as const, name: '矩形',
        x: 200, y: 100, width: 40, height: 30, cornerRadius: 4, strokeWidth: 2,
        rotation: 30, opacity: 1 },
      { id: 'locked', type: 'shape' as const, shape: 'rectangle' as const, name: '锁定图层',
        x: 50, y: 50, width: 30, height: 30, rotation: 0, opacity: 1, locked: true },
    ]
    const nodes = new Map(layers.map((layer) => [`#${layer.id}`, new KonvaGroup(layer)]))
    konvaMocks.findOne.mockImplementation((selector) => nodes.get(selector) ?? null)
    const composite = imageNode('pimage_group_transform', {
      kind: 'composite',
      imageAssetId: 'asset_composite',
      editor: { version: 1, width: 800, height: 600, sourceAssetId: 'asset_source', layers },
    })
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId, imageNodes: [composite] })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: vi.fn(async () => ({ assetId: 'asset_transformed' })),
    })

    const card = await screen.findByTestId('flow-image-node-pimage_group_transform')
    fireEvent.mouseEnter(card)
    fireEvent.click(within(card).getByTestId('image-edit-pimage_group_transform'))
    const editor = await screen.findByTestId('production-image-editor')
    const select = (name: string, shiftKey = false) =>
      fireEvent.click(within(editor).getByRole('button', { name }), { shiftKey })
    select('标题')
    select('矩形', true)
    select('锁定图层', true)

    const bounds = within(editor).getByTestId('image-editor-selection-bounds')
    const [target] = konvaMocks.transformerNodes.mock.lastCall?.[0] ?? []
    expect(target?.name()).toBe('image-editor-selection-bounds')
    expect(target?.position()).toEqual({ x: 100, y: 100 })
    if (!target) throw new Error('expected group transform target')
    fireEvent.mouseDown(bounds)
    target.setAttrs({ x: 300, y: 150, rotation: 90, scaleX: 2, scaleY: 2 })
    fireEvent.mouseMove(bounds)
    expect(nodes.get('#shape')?.x()).toBeCloseTo(300)
    expect(nodes.get('#shape')?.y()).toBeCloseTo(350)
    expect(nodes.get('#shape')?.rotation()).toBe(120)
    expect(nodes.get('#locked')?.position()).toEqual({ x: 50, y: 50 })
    fireEvent.mouseUp(bounds)

    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    fireEvent.keyDown(editor, { key: 'Z', ctrlKey: true, shiftKey: true })
    fireEvent.click(within(editor).getByTestId('production-image-editor-close'))
    await waitFor(() => expect(screen.queryByTestId('production-image-editor')).not.toBeInTheDocument())
    const saved = session.getProductionRoll(roll.id)?.imageNodes?.[0]?.editor?.layers
    expect(saved?.[0]).toMatchObject({
      x: 300, y: 150, width: 160, fontSize: 40, letterSpacing: 4, rotation: 90,
    })
    expect(saved?.[1]).toMatchObject({
      x: expect.closeTo(300), y: expect.closeTo(350), width: 80, height: 60,
      cornerRadius: 8, strokeWidth: 4, rotation: 120,
    })
    expect(saved?.[2]).toEqual(layers[2])
  })

  test('工具栏上传失败不留下空图片卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const upload = vi.fn(async () => {
      throw new Error('upload failed')
    })
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    const toolbar = await screen.findByTestId('production-toolbar')
    fireEvent.change(within(toolbar).getByTestId('production-upload-media-input'), {
      target: { files: [new File(['broken'], 'broken.png', { type: 'image/png' })] },
    })

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(session.getProductionRoll(roll.id)?.imageNodes).toBeUndefined()
    expect(screen.queryByTestId(/^flow-image-node-/)).not.toBeInTheDocument()
  })

  test('图片名称 hover 高亮,双击后才进入编辑并持久化', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { name: '旧名称' })],
    })
    renderView(session, entityStore)

    const trigger = await screen.findByTestId('image-name-trigger-pimage_1')
    expect(trigger).toHaveTextContent('旧名称')
    expect(trigger).toHaveClass('hover:bg-muted/75', 'cursor-text')
    expect(screen.queryByRole('textbox', { name: '图片名称' })).not.toBeInTheDocument()
    fireEvent.doubleClick(trigger)

    const name = await screen.findByRole('textbox', { name: '图片名称' })
    expect(name).toHaveClass(
      'w-auto',
      '[field-sizing:content]',
      'text-xs',
      'md:text-xs',
      'leading-4',
      'font-normal',
      'border',
      'border-border/80',
    )
    expect(name.className).not.toContain('focus-visible:border-')
    expect(name).not.toHaveClass('w-full')
    fireEvent.change(name, { target: { value: '红色雨伞' } })
    fireEvent.blur(name)
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.name).toBe('红色雨伞')
    expect(screen.getByTestId('image-name-trigger-pimage_1')).toHaveTextContent('红色雨伞')
  })

  test('上传成功写当前图片,失败保留旧图并提示', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { kind: 'upload' })],
    })
    const upload = vi.fn(async () => ({ assetId: 'asset_uploaded' }))
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })
    expect(await screen.findByTestId('image-upload-trigger-pimage_1')).toHaveTextContent('上传图片')
    fireEvent.change(await screen.findByTestId('image-upload-input-pimage_1'), {
      target: { files: [new File(['image'], 'reference.png', { type: 'image/png' })] },
    })
    await waitFor(() => expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe('asset_uploaded'))
    expect(upload).toHaveBeenCalledWith(expect.any(File), 'production_image')
    expect(await screen.findByRole('img', { name: '图片节点参考图' })).toHaveAttribute('src', '/api/assets/asset_uploaded')
    expect(screen.queryByTestId('image-upload-trigger-pimage_1')).not.toBeInTheDocument()
    expect(screen.queryByTestId('image-upload-surface-pimage_1')).not.toBeInTheDocument()

    upload.mockRejectedValueOnce(new Error('upload failed'))
    fireEvent.change(screen.getByTestId('image-upload-input-pimage_1'), {
      target: { files: [new File(['replacement'], 'replacement.png', { type: 'image/png' })] },
    })
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe('asset_uploaded')
  })

  test('上传图片卡片选中后可直接粘贴图片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { kind: 'upload' })],
    })
    const upload = vi.fn(async () => ({ assetId: 'asset_pasted' }))
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.click(screen.getByTestId('rf-select-image:pimage_1'))
    const file = new File(['pasted-image'], 'pasted.png', { type: 'image/png' })
    fireEvent.paste(document.body, {
      clipboardData: {
        files: [file],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
      },
    })

    await waitFor(() => expect(upload).toHaveBeenCalledWith(file, 'production_image'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe('asset_pasted'),
    )
  })

  test('空图提示词从顶部录入,有图时才挂载底部悬浮输入栏', async () => {
    const { session, entityStore } = makeWorld()
    const emptyRoll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_empty')],
    })
    const { unmount } = renderView(session, entityStore)
    expect(await screen.findByTestId('image-empty-state-pimage_empty')).toBeInTheDocument()
    expect(screen.getByTestId('image-empty-prompt-pimage_empty')).toBeInTheDocument()
    expect(screen.queryByTestId('image-prompt-surface-pimage_empty')).not.toBeInTheDocument()
    unmount()
    session.upsertProductionRoll({
      ...session.getProductionRoll(emptyRoll.id)!,
      imageNodes: [imageNode('pimage_empty', { imageAssetId: 'asset_existing' })],
    })
    renderView(session, entityStore)
    const surface = await screen.findByTestId('image-prompt-surface-pimage_empty')
    expect(within(surface).getByRole('textbox', { name: '图片提示词' })).toHaveClass('bg-transparent!')
    expect(surface).toHaveClass('opacity-0')
    expect(surface).toHaveClass('group-hover/image:opacity-100')
    expect(surface).toHaveClass('group-focus-within/image:opacity-100')
    expect(surface.firstElementChild).toHaveClass(
      'group/surface',
      'bg-neutral-950/20',
      'hover:bg-neutral-950/45',
    )
    expect(surface.firstElementChild?.firstElementChild).toHaveClass(
      'opacity-50',
      'group-hover/surface:opacity-100',
      'group-focus-within/surface:opacity-100',
    )
  })

  test('生图卡片不提供上传和参考图选择器,可通过端口引用图片生成', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        imageNode('pimage_1', { prompt: '参考雨伞生成新图', createdAt: 1 }),
        imageNode('pimage_2', { name: '红色雨伞', imageAssetId: 'asset_ref', createdAt: 2 }),
      ],
    })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)
    const target = await screen.findByTestId('flow-image-node-pimage_1')
    expect(within(target).queryByTestId('image-reference-picker-pimage_1')).not.toBeInTheDocument()
    expect(within(target).queryByTestId('image-upload-input-pimage_1')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByTestId('rf-connect-image:pimage_2->image:pimage_1'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.referenceNodeIds).toEqual([
        'image:pimage_2',
      ]),
    )
    expect(within(target).getByTestId('image-reference-chips-pimage_1')).toBeInTheDocument()
    const footer = within(target).getByTestId('image-empty-footer-pimage_1')
    expect(within(footer).getByTestId('image-reference-chips-pimage_1')).toBeInTheDocument()
    expect(within(footer).getByTestId('image-empty-controls-pimage_1')).toBeInTheDocument()
    const chip = within(footer).getByTestId('image-reference-chips-pimage_1')
      .firstElementChild as HTMLElement
    expect(chip).toHaveClass('rounded-lg')
    const thumbnail = chip.querySelector('img')
    expect(thumbnail?.parentElement).toHaveClass(
      'flex',
      'size-7',
      'items-center',
      'justify-center',
    )
    expect(thumbnail).toHaveClass(
      'rounded-md',
      'duration-[250ms]',
      'group-hover/ref:size-6',
    )
    expect(chip.querySelector('button')).toHaveClass(
      'border',
      'border-border!',
      'bg-background!',
      'opacity-0',
      'group-hover/ref:opacity-100',
    )

    const prompt = within(target).getByRole('textbox', { name: '图片提示词' })
    fireEvent.keyDown(prompt, { key: 'Enter' })
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(true))
    expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
      mode: 'image_to_image',
      referenceAssetIds: ['asset_ref'],
      targetAssetType: 'production_image',
      refId: 'pimage_1',
    })
  })

  test('生图卡片使用胶片风格参考图和已连接的图片', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      artStyle: '复古胶片',
      imageNodes: [
        imageNode('pimage_style', { prompt: '雨中的红伞', referenceNodeIds: ['image:pimage_ref'] }),
        imageNode('pimage_ref', { imageAssetId: 'asset_umbrella' }),
      ],
    })
    const api = fakeApi(() => [])
    vi.stubGlobal('fetch', vi.fn(async () => new Response('retro preview', {
      headers: { 'content-type': 'image/webp' },
    })))
    renderView(session, entityStore, { ...api, upload: async () => ({ assetId: 'asset_retro_style' }) })

    const target = await screen.findByTestId('flow-image-node-pimage_style')
    fireEvent.keyDown(within(target).getByRole('textbox', { name: '图片提示词' }), { key: 'Enter' })
    await waitFor(() => expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
      prompt: '雨中的红伞',
      mode: 'image_to_image',
      referenceAssetIds: ['asset_retro_style', 'asset_umbrella'],
      brief: { artStyle: '复古胶片', references: [expect.stringMatching(/风格参考图.*色彩/)] },
    }))
  })

  test('历史版本在图片下方切换,不触发重新生成', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        imageNode('pimage_1', {
          imageAssetId: 'asset_v2',
          imageVersionAssetIds: ['asset_v1', 'asset_v2'],
        }),
      ],
    })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)

    expect(await screen.findByTestId('image-version-strip-pimage_1')).toBeInTheDocument()
    expect(screen.getByTestId('image-version-strip-pimage_1').firstElementChild).toHaveClass(
      'group/version-strip',
      'bg-card/55',
      'hover:bg-card/90',
    )
    expect(screen.getByTestId('image-version-strip-content-pimage_1')).toHaveClass(
      'opacity-50',
      'group-hover/version-strip:opacity-100',
      'group-focus-within/version-strip:opacity-100',
    )
    fireEvent.click(screen.getByRole('button', { name: '版本 1' }))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe('asset_v1'),
    )
    expect(screen.getByRole('img', { name: '图片节点参考图' })).toHaveAttribute(
      'src',
      '/api/assets/asset_v1',
    )
    expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(false)
  })

  test('Enter 以独立文生图提交,Shift+Enter 只换行', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      aspectRatio: '9:16',
      imageNodes: [imageNode()],
    })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)
    const prompt = await screen.findByRole('textbox', { name: '图片提示词' })
    const generate = screen.getByRole('button', { name: '生成图片' })
    expect(generate).toBeDisabled()
    fireEvent.change(prompt, { target: { value: '雨夜霓虹' } })
    fireEvent.keyDown(prompt, { key: 'Enter', isComposing: true })
    expect(api.calls.filter((call) => call.url.endsWith('/image-gen/jobs'))).toHaveLength(0)
    fireEvent.keyDown(prompt, { key: 'Enter', shiftKey: true })
    expect(api.calls.filter((call) => call.url.endsWith('/image-gen/jobs'))).toHaveLength(0)
    fireEvent.keyDown(prompt, { key: 'Enter' })
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(true))
    const call = api.calls.find((item) => item.url.endsWith('/image-gen/jobs'))!
    const expectedOperationId = session.getProductionRoll(roll.id)?.imageNodes?.[0]?.operationId
    expect(call.body).toMatchObject({
      prompt: '雨夜霓虹',
      mode: 'text_to_image',
      size: { width: 1080, height: 1920 },
      targetAssetType: 'production_image',
      refId: 'pimage_1',
      binding: {
        entity: 'productionImage', entityId: 'pimage_1', rollId: roll.id,
        sceneId: 'scene_001', expectedOperationId,
      },
    })
    expect(call.body?.referenceAssetIds).toBeUndefined()
    expect(call.url).not.toContain('agent-jobs')
  })

  test('图片工具栏画幅选择控制生成尺寸', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      aspectRatio: '9:16',
      imageNodes: [imageNode()],
    })
    const api = fakeApi(() => [])
    renderView(session, entityStore, api)

    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const ratio = within(node).getByRole('button', { name: '图片生成画幅' })
    expect(ratio).toHaveTextContent('9:16')
    expect(ratio).toHaveClass('h-7', 'min-w-14', 'px-2.5')
    expect(ratio.querySelector('[data-aspect-ratio-glyph]')).toBeNull()
    fireEvent.click(ratio)
    const wideOption = await screen.findByTestId('image-aspect-option-pimage_1-16:9')
    expect(wideOption.closest('[data-slot="dropdown-menu-positioner"]')).toHaveAttribute(
      'data-collision-boundary',
      'custom',
    )
    const landscapeGlyph = wideOption.querySelector('[data-aspect-ratio-glyph="16:9"]')
    expect(landscapeGlyph).not.toBeNull()
    expect(landscapeGlyph).toHaveClass('size-6', 'rounded-[8px]', 'bg-muted/55')
    expect(landscapeGlyph?.firstElementChild).toHaveStyle({
      width: '12px',
      height: '6.75px',
    })
    fireEvent.click(wideOption)
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.aspectRatio).toBe('16:9'),
    )

    const prompt = within(node).getByRole('textbox', { name: '图片提示词' })
    fireEvent.change(prompt, { target: { value: '宽幅雨夜霓虹' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(true))
    expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
      prompt: '宽幅雨夜霓虹',
      size: { width: 1920, height: 1080 },
    })
  })

  test('工具栏下拉选项打开后不会被 hover 延时隐藏', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      aspectRatio: '9:16',
      imageNodes: [imageNode()],
    })
    renderView(session, entityStore, fakeApi(() => []))

    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const toolbar = screen.getByTestId('flow-image-node-pimage_1-toolbar')
    fireEvent.mouseLeave(node)
    fireEvent.mouseEnter(toolbar)
    const trigger = within(toolbar).getByRole('button', { name: '图片生成画幅' })
    await act(async () => {
      fireEvent.pointerDown(trigger, { pointerType: 'mouse', button: 0 })
      fireEvent.mouseDown(trigger, { button: 0 })
      fireEvent.mouseUp(trigger, { button: 0 })
      fireEvent.click(trigger, { detail: 1 })
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    const option = await screen.findByTestId('image-aspect-option-pimage_1-16:9')
    expect(trigger).toHaveAttribute('data-popup-open')

    await act(async () => {
      fireEvent.blur(trigger, { relatedTarget: option })
      fireEvent.mouseLeave(toolbar)
      await new Promise((resolve) => window.setTimeout(resolve, 180))
    })
    expect(option).toBeInTheDocument()
    expect(toolbar).toBeInTheDocument()
  })

  test('工具栏下拉选项支持鼠标完整点击与键盘打开', async () => {
    const user = userEvent.setup()
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      aspectRatio: '9:16',
      imageNodes: [imageNode()],
    })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const trigger = within(screen.getByTestId('flow-image-node-pimage_1-toolbar')).getByRole(
      'button',
      { name: '图片生成画幅' },
    )
    await user.pointer({ target: trigger, keys: '[MouseLeft>]' })
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'))
    await user.pointer({ target: trigger, keys: '[/MouseLeft]' })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByTestId('image-aspect-option-pimage_1-16:9')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByTestId('image-aspect-option-pimage_1-16:9')).not.toBeInTheDocument(),
    )
    expect(trigger).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.click(await screen.findByTestId('image-aspect-option-pimage_1-16:9'))
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.aspectRatio).toBe('16:9')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  test('图片卡片按原图实际比例显示,不跟随生成画幅', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        imageNode('pimage_1', {
          aspectRatio: '9:16',
          imageAssetId: 'asset_wide',
        }),
      ],
    })
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-image-node-pimage_1')
    const frame = within(node).getByTestId('image-card-frame-pimage_1')
    expect(frame.closest('.nodrag')).toBeNull()
    expect(frame.style.aspectRatio.replace(/\s+/g, ' ')).toBe('1 / 1')
    const image = within(node).getByRole('img', { name: '图片节点参考图' })
    expect(image).toHaveAttribute('draggable', 'false')
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 1600 })
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 900 })
    fireEvent.load(image)
    expect(frame.style.aspectRatio.replace(/\s+/g, ' ')).toBe('1600 / 900')
  })

  test('运行中恢复互斥,失败保留旧图并用当前提示词重试', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { prompt: '旧提示词', imageAssetId: 'asset_old' })],
    })
    const running: ImageGenJobDto = {
      id: 'ijob_running', dramaId: 'ws', provider: 'fake', model: null, status: 'running',
      request: {
        prompt: '旧提示词', mode: 'text_to_image', size: { width: 1920, height: 1080 },
        targetAssetType: 'production_image', referenceAssetIds: [], n: 1, options: {}, refId: 'pimage_1',
      },
      assetIds: null, error: null, createdAt: 1, updatedAt: 1,
    }
    const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [running])
    renderView(session, entityStore, api)
    expect(await screen.findByRole('button', { name: '重新生成图片' })).toBeDisabled()
    expect(screen.queryByTestId('image-upload-input-pimage_1')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: '图片节点参考图' })).toHaveAttribute('src', '/api/assets/asset_old')
  })

  test('生图失败详情在弹窗中显示，重试使用当前提示词并保留旧图', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { prompt: '旧提示词', imageAssetId: 'asset_old' })],
    })
    const failed: ImageGenJobDto = {
      id: 'ijob_failed', dramaId: 'ws', provider: 'fake', model: null, status: 'failed',
      request: {
        prompt: '旧提示词', mode: 'text_to_image', size: { width: 1920, height: 1080 },
        targetAssetType: 'production_image', referenceAssetIds: [], n: 1, options: {}, refId: 'pimage_1',
      },
      assetIds: null, error: { code: 'FAILED', message: 'provider failed' }, createdAt: 2, updatedAt: 2,
    }
    const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [failed])
    renderView(session, entityStore, api)

    const card = await screen.findByTestId('flow-image-node-pimage_1')
    const failureButton = await within(card).findByRole('button', { name: '生图失败' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(card).not.toHaveTextContent('provider failed')
    expect(screen.getByRole('img', { name: '图片节点参考图' })).toHaveAttribute('src', '/api/assets/asset_old')
    fireEvent.change(screen.getByRole('textbox', { name: '图片提示词' }), { target: { value: '当前提示词' } })
    fireEvent.click(failureButton)
    const dialog = await screen.findByRole('alertdialog', { name: '生图失败' })
    expect(dialog).toHaveTextContent('provider failed')
    expect(card).not.toContainElement(dialog)
    fireEvent.click(within(dialog).getByRole('button', { name: '重试' }))
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(true))
    await waitFor(() => expect(screen.getByRole('button', { name: '重新生成图片' })).toBeDisabled())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body?.prompt).toBe('当前提示词')
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe('asset_old')
  })

  test.each(['submit', 'job'] as const)('生图提交失败直接弹窗 (%s)', async (phase) => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { prompt: '雨夜霓虹' })],
    })
    const api = fakeApi(() => [])
    const error = { code: 'FAILED', message: 'image provider rejected the request' }
    const fetchFn: typeof fetch = async (url, init) => {
      if (!String(url).endsWith('/image-gen/jobs') || init?.method !== 'POST') {
        return api.fetchFn(url, init)
      }
      if (phase === 'submit') return json({ error }, 400)
      const response = await api.fetchFn(url, init)
      const { job } = await response.json() as { job: ImageGenJobDto }
      return json({ job: { ...job, status: 'failed', error } })
    }
    renderView(session, entityStore, { fetchFn })

    const generate = await screen.findByRole('button', { name: '生成图片' })
    await waitFor(() => expect(generate).toBeEnabled())
    fireEvent.click(generate)
    const dialog = await screen.findByRole('alertdialog', { name: '生图失败' })
    expect(dialog).toHaveTextContent(error.message)
    expect(screen.getByTestId('flow-image-node-pimage_1')).not.toHaveTextContent(error.message)
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(generate).toBeEnabled()
  })

  test('同步成功且操作令牌未变化时立即显示新图', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode()],
    })
    const base = fakeApi(() => [])
    const fetchFn = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith('/image-gen/jobs') && init?.method === 'POST') {
        const request = JSON.parse(String(init.body)) as Record<string, unknown>
        return json({ job: {
          id: 'ijob_sync', dramaId: 'ws', provider: 'fake', model: null, status: 'succeeded',
          request, assetIds: ['asset_sync'], error: null, createdAt: 100, updatedAt: 100,
        } })
      }
      return base.fetchFn(String(url), init)
    }) as typeof fetch
    renderView(session, entityStore, { fetchFn })
    const prompt = await screen.findByRole('textbox', { name: '图片提示词' })
    fireEvent.change(prompt, { target: { value: '雨夜霓虹' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })
    await waitFor(() => expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBe('asset_sync'))
    expect(await screen.findByRole('img', { name: '图片节点参考图' })).toHaveAttribute('src', '/api/assets/asset_sync')
  })

  test('同步成功按操作令牌回填,迟到结果不覆盖新操作', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode()],
    })
    const base = fakeApi(() => [])
    let release!: () => void
    const pending = new Promise<void>((resolve) => { release = resolve })
    let requestBody: Record<string, unknown> | undefined
    const fetchFn = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith('/image-gen/jobs') && init?.method === 'POST') {
        requestBody = JSON.parse(String(init.body)) as Record<string, unknown>
        await pending
        return json({ job: {
          id: 'ijob_sync', dramaId: 'ws', provider: 'fake', model: null, status: 'succeeded',
          request: requestBody, assetIds: ['asset_sync'], error: null, createdAt: 100, updatedAt: 100,
        } })
      }
      return base.fetchFn(String(url), init)
    }) as typeof fetch
    renderView(session, entityStore, { fetchFn })
    const prompt = await screen.findByRole('textbox', { name: '图片提示词' })
    fireEvent.change(prompt, { target: { value: '第一版' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })
    await waitFor(() => expect(requestBody).toBeDefined())
    fireEvent.change(prompt, { target: { value: '第二版' } })
    fireEvent.blur(prompt)
    release()
    await waitFor(() => expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.prompt).toBe('第二版'))
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId).toBeUndefined()
  })
  test('远端提示词同步到干净编辑器,无修改 blur 不回滚', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { prompt: '本地初始' })],
    })
    renderView(session, entityStore)
    const prompt = await screen.findByRole('textbox', { name: '图片提示词' })
    expect(prompt).toHaveValue('本地初始')

    const remote = createDramaSession(session.exportSnapshot())
    const remoteRoll = remote.getProductionRoll(roll.id)!
    remote.upsertProductionRoll({
      ...remoteRoll,
      imageNodes: remoteRoll.imageNodes?.map((node) => ({ ...node, prompt: '远端更新' })),
    })
    act(() => {
      session.importUpdate(remote.exportUpdate())
    })
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.prompt).toBe('远端更新')

    await waitFor(() => expect(prompt).toHaveValue('远端更新'))
    fireEvent.focus(prompt)
    fireEvent.blur(prompt)
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.prompt).toBe('远端更新')
  })

  test('远端提示词不覆盖正在编辑的本地草稿', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { prompt: '本地初始' })],
    })
    renderView(session, entityStore)
    const prompt = await screen.findByRole('textbox', { name: '图片提示词' })
    fireEvent.change(prompt, { target: { value: '本地编辑中' } })

    const remote = createDramaSession(session.exportSnapshot())
    const remoteRoll = remote.getProductionRoll(roll.id)!
    remote.upsertProductionRoll({
      ...remoteRoll,
      imageNodes: remoteRoll.imageNodes?.map((node) => ({ ...node, prompt: '远端更新' })),
    })
    act(() => {
      session.importUpdate(remote.exportUpdate())
    })

    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.prompt).toBe('远端更新'),
    )
    expect(prompt).toHaveValue('本地编辑中')
    fireEvent.blur(prompt)
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.prompt).toBe('本地编辑中')
  })

  test('局部重绘使用独立提示词并生成新的图片卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        imageNode('pimage_1', {
          prompt: '保留原提示词',
          imageAssetId: 'asset_old',
          aspectRatio: '4:3',
        }),
      ],
    })
    const upload = vi.fn(async () => ({ assetId: 'asset_mask' }))
    const api = fakeImageModelApi()
    const originalGetContext = HTMLCanvasElement.prototype.getContext
    const originalToBlob = HTMLCanvasElement.prototype.toBlob
    const context = {
      fillStyle: '',
      strokeStyle: '',
      lineCap: '',
      lineJoin: '',
      lineWidth: 0,
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    }
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => context,
    })
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: (callback: BlobCallback) => callback(new Blob(['mask'], { type: 'image/png' })),
    })
    try {
      renderView(session, entityStore, { fetchFn: api.fetchFn, upload })
      const imageNodeCard = await screen.findByTestId('flow-image-node-pimage_1')
      fireEvent.mouseEnter(imageNodeCard)
      const inpaint = within(imageNodeCard).getByRole('button', { name: '局部重绘' })
      expect(inpaint).toBeDisabled()
      fireEvent.click(await within(imageNodeCard).findByRole('button', { name: '选择模型' }))
      fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Detailed Image' }))
      expect(inpaint).toBeEnabled()
      fireEvent.click(inpaint)

      const frame = within(imageNodeCard).getByTestId('image-card-frame-pimage_1')
      const inpaintSurface = within(imageNodeCard).getByTestId('image-inpaint-surface-pimage_1')
      const cardSurface = within(imageNodeCard).getByTestId('flow-image-node-pimage_1-surface')
      expect(cardSurface).toContainElement(frame)
      expect(cardSurface.nextElementSibling).toBe(inpaintSurface)
      expect(inpaintSurface.className).not.toContain('absolute')

      const source = await screen.findByTestId('inpaint-source-image')
      Object.defineProperty(source, 'naturalWidth', { configurable: true, value: 1024 })
      Object.defineProperty(source, 'naturalHeight', { configurable: true, value: 1024 })
      fireEvent.load(source)

      const mask = await screen.findByTestId('inpaint-mask-canvas')
      mask.getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        top: 0,
        right: 200,
        bottom: 200,
        left: 0,
        toJSON: () => ({}),
      })
      fireEvent.pointerDown(mask, { clientX: 60, clientY: 180 })
      fireEvent.pointerMove(mask, { clientX: 140, clientY: 195 })
      fireEvent.pointerUp(mask, { clientX: 140, clientY: 195 })
      expect(mask.querySelector('path')).toHaveAttribute('stroke', '#7fc46e')

      for (const clientX of [25, 175]) {
        fireEvent.pointerDown(mask, { clientX, clientY: 50 })
        fireEvent.pointerUp(mask, { clientX, clientY: 50 })
      }
      const strokePaths = [...mask.querySelectorAll('g > path:first-child')]
      expect(strokePaths).toHaveLength(3)
      expect(strokePaths.slice(1).map((path) => path.getAttribute('d'))).toEqual([
        'M 128 256 l 0.01 0',
        'M 896 256 l 0.01 0',
      ])

      const inpaintPrompt = within(imageNodeCard).getByRole('textbox', {
        name: '局部重绘提示词',
      })
      expect(inpaintPrompt).toHaveValue('')
      expect(
        within(imageNodeCard).queryByRole('textbox', { name: '图片提示词' }),
      ).not.toBeInTheDocument()
      const apply = within(imageNodeCard).getByRole('button', { name: '应用局部重绘' })
      expect(apply).toBeDisabled()
      fireEvent.change(inpaintPrompt, { target: { value: ' \n ' } })
      expect(apply).toBeDisabled()
      fireEvent.change(inpaintPrompt, { target: { value: '换成蓝色外套' } })

      await waitFor(() => expect(apply).toBeEnabled())
      fireEvent.click(apply)
      expect(within(frame).getByTestId('media-busy')).toHaveAttribute('data-busy', 'false')

      await waitFor(() => expect(upload).toHaveBeenCalledWith(expect.any(Blob), 'production_image'))
      expect(context.arc).toHaveBeenCalledTimes(2)
      expect(context.stroke).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(true))
      const body = api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body
      const imageNodes = session.getProductionRoll(roll.id)?.imageNodes ?? []
      const sourceNode = imageNodes.find((item) => item.id === 'pimage_1')
      const resultNode = imageNodes.find((item) => item.id !== 'pimage_1')
      expect(body).toMatchObject({
        provider: 'alternate',
        model: 'detail',
        prompt: '换成蓝色外套',
        mode: 'edit',
        referenceAssetIds: ['asset_old'],
        maskAssetId: 'asset_mask',
        size: { width: 1024, height: 1024 },
      })
      expect(imageNodes).toHaveLength(2)
      expect(sourceNode).toMatchObject({
        prompt: '保留原提示词',
        imageAssetId: 'asset_old',
      })
      expect(sourceNode?.imageVersionAssetIds).toBeUndefined()
      expect(resultNode).toMatchObject({
        modelSelection: { provider: 'alternate', model: 'detail' },
        prompt: '换成蓝色外套',
        aspectRatio: '4:3',
        operationId: expect.any(String),
      })
      expect(body).toMatchObject({
        refId: resultNode?.id,
        binding: {
          entity: 'productionImage',
          entityId: resultNode?.id,
          rollId: roll.id,
          expectedOperationId: resultNode?.operationId,
        },
      })
    } finally {
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
        configurable: true,
        value: originalGetContext,
      })
      Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
        configurable: true,
        value: originalToBlob,
      })
    }
  })

  test('局部重绘可以只用提示词和原图提交', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { imageAssetId: 'asset_old', aspectRatio: '4:3' })],
    })
    const upload = vi.fn(async () => ({ assetId: 'asset_mask' }))
    const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], true)
    renderView(session, entityStore, { fetchFn: api.fetchFn, upload })

    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const inpaint = within(node).getByRole('button', { name: '局部重绘' })
    await waitFor(() => expect(inpaint).toBeEnabled())
    fireEvent.click(inpaint)

    const prompt = within(node).getByRole('textbox', { name: '局部重绘提示词' })
    const apply = within(node).getByRole('button', { name: '应用局部重绘' })
    expect(apply).toBeDisabled()
    fireEvent.change(prompt, { target: { value: '  换成傍晚的光线  ' } })
    expect(apply).toBeEnabled()
    fireEvent.click(apply)

    await waitFor(() => expect(prompt).not.toBeInTheDocument())
    const body = api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body
    expect(body).toMatchObject({
      prompt: '换成傍晚的光线',
      mode: 'edit',
      referenceAssetIds: ['asset_old'],
      size: { width: 1440, height: 1080 },
    })
    expect(body).not.toHaveProperty('maskAssetId')
    expect(upload).not.toHaveBeenCalled()
    expect(session.getProductionRoll(roll.id)?.imageNodes).toMatchObject([
      { id: 'pimage_1', imageAssetId: 'asset_old' },
      { id: body?.refId, prompt: '换成傍晚的光线' },
    ])
  })

  test('制片局部重绘关闭选图弹窗后保留草稿，并提交连入的参考图', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        imageNode('pimage_1', { imageAssetId: 'asset_old', referenceNodeIds: ['image:pimage_2'] }),
        imageNode('pimage_2', { name: '布光照片', imageAssetId: 'asset_lighting' }),
      ],
    })
    const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], true)
    renderView(session, entityStore, api)
    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const inpaint = within(node).getByRole('button', { name: '局部重绘' })
    await waitFor(() => expect(inpaint).toBeEnabled())
    fireEvent.click(inpaint)
    const prompt = within(node).getByRole('textbox', { name: '局部重绘提示词' })
    fireEvent.change(prompt, { target: { value: '按布光照片修改光线' } })

    const addReference = within(node).getByRole('button', { name: '添加参考图' })
    expect(addReference.querySelectorAll('svg')).toHaveLength(1)
    const user = userEvent.setup()
    await user.click(addReference)
    await screen.findByRole('menuitem', { name: '选择资源' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(prompt).toHaveValue('按布光照片修改光线')

    const openPicker = async () => {
      await user.click(addReference)
      await user.click(await screen.findByRole('menuitem', { name: '选择资源' }))
      return within(await screen.findByRole('dialog', { name: '添加参考图' }))
    }
    let picker = await openPicker()
    fireEvent.click(picker.getByRole('button', { name: '布光照片' }))
    fireEvent.click(picker.getByRole('button', { name: '取消' }))
    expect(prompt).toHaveValue('按布光照片修改光线')
    picker = await openPicker()
    expect(picker.getByRole('button', { name: '布光照片' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(picker.getByRole('button', { name: '布光照片' }))
    fireEvent.click(picker.getByRole('button', { name: '添加 1 张' }))
    fireEvent.click(within(node).getByRole('button', { name: '应用局部重绘' }))
    await waitFor(() => expect(api.calls.find((call) => call.url.endsWith('/image-gen/jobs'))?.body).toMatchObject({
      referenceAssetIds: ['asset_old', 'asset_lighting'],
    }))
  })

  test('局部重绘聚焦图片，按 Escape 或点击遮罩退出', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { imageAssetId: 'asset_old' })],
    })
    const api = fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], true)
    renderView(session, entityStore, { fetchFn: api.fetchFn })
    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.click(screen.getByTestId('rf-select-image:pimage_1'))
    const openInpaint = () => fireEvent.click(within(node).getByRole('button', { name: '局部重绘' }))
    const flow = screen.getByTestId('react-flow')

    openInpaint()
    expect(screen.getByTestId('production-inpaint-backdrop')).toBeInTheDocument()
    expect(flow).toHaveAttribute('data-nodes-connectable', 'false')
    expect(flow).toHaveAttribute('data-selection-on-drag', 'false')
    expect(flow).toHaveAttribute('data-pan-on-scroll', 'false')
    expect(flow).toHaveAttribute('data-zoom-on-scroll', 'false')
    const brush = within(node).getByRole('slider', { name: '笔刷大小' })
    const brushPreview = within(node).getByTestId('image-inpaint-brush-preview-pimage_1')
    expect(brushPreview).toHaveStyle({ width: '8px', height: '8px' })
    fireEvent.change(brush, { target: { value: '18' } })
    expect(brushPreview).toHaveStyle({ width: '18px', height: '18px' })
    const prompt = within(node).getByRole('textbox', { name: '局部重绘提示词' })
    fireEvent.click(prompt)
    expect(prompt).toBeInTheDocument()
    fireEvent.change(prompt, { target: { value: '未提交的编辑' } })
    fireEvent.keyDown(prompt, { key: 'Escape' })
    expect(prompt).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-inpaint-backdrop')).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-selection-status')).not.toBeInTheDocument()
    expect(screen.getByTestId('rf-node-image:pimage_1')).toHaveAttribute('data-selected', 'true')
    expect(flow).toHaveAttribute('data-nodes-connectable', 'true')
    expect(flow).toHaveAttribute('data-selection-on-drag', 'true')
    expect(flow).toHaveAttribute('data-pan-on-scroll', 'true')
    expect(flow).toHaveAttribute('data-zoom-on-scroll', 'true')

    openInpaint()
    expect(within(node).getByRole('textbox', { name: '局部重绘提示词' })).toHaveValue('')
    fireEvent.click(screen.getByTestId('production-inpaint-backdrop'))
    expect(screen.queryByTestId('production-inpaint-backdrop')).not.toBeInTheDocument()
    expect(within(node).queryByRole('textbox', { name: '局部重绘提示词' })).not.toBeInTheDocument()

    openInpaint()
    fireEvent.click(screen.getByTestId('rf-pane-context'))
    expect(screen.queryByTestId('production-inpaint-backdrop')).not.toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(api.calls.some((call) => call.url.endsWith('/image-gen/jobs'))).toBe(false)
  })

  test('当前模型不支持蒙版时禁用局部重绘', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { imageAssetId: 'asset_old' })],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => []).fetchFn,
      upload: async () => ({ assetId: 'asset_uploaded' }),
    })
    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const inpaint = within(node).getByRole('button', { name: '局部重绘' })
    expect(inpaint).toBeDisabled()
    expect(inpaint).toHaveClass('size-7')
    expect(inpaint).toHaveAttribute(
      'title',
      '当前图片模型不支持蒙版局部重绘',
    )
  })

  test('图片工具栏打开预览，双击仍可预览', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_1', { imageAssetId: 'asset_current' })],
    })
    renderView(session, entityStore, fakeApi(() => []))

    const node = await screen.findByTestId('flow-image-node-pimage_1')
    fireEvent.mouseEnter(node)
    const toolbar = within(node).getByTestId('flow-image-node-pimage_1-toolbar')
    fireEvent.click(within(toolbar).getByTestId('image-preview-pimage_1'))
    const overlay = await screen.findByTestId('image-preview-overlay')
    expect(within(overlay).getByRole('img')).toHaveAttribute('src', '/api/assets/asset_current')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(overlay).not.toBeInTheDocument())

    fireEvent.doubleClick(within(node).getByRole('img'))
    expect(await screen.findByTestId('image-preview-overlay')).toBeInTheDocument()
  })

  test('图片编辑节点在卡片悬浮时提供居中编辑入口', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        imageNode('pimage_composite', {
          kind: 'composite',
          imageAssetId: 'asset_composite',
          editor: {
            version: 1,
            width: 1200,
            height: 800,
            sourceAssetId: 'asset_source',
            layers: [],
          },
        }),
      ],
    })
    renderView(session, entityStore, {
      fetchFn: fakeApi(() => [], VIDEO_PROVIDERS, 3, () => [], true).fetchFn,
    })
    const node = await screen.findByTestId('flow-image-node-pimage_composite')
    fireEvent.mouseEnter(node)

    expect(within(node).getByTestId('image-edit-pimage_composite')).toBeInTheDocument()
    expect(
      within(node).queryByRole('button', { name: '局部重绘' }),
    ).not.toBeInTheDocument()
    const edit = within(node).getByTestId('image-edit-center-pimage_composite')
    expect(edit).toHaveClass('pointer-events-none', 'opacity-0', 'group-hover/flow:opacity-100')
    fireEvent.click(edit)
    expect(await screen.findByTestId('production-image-editor')).toBeInTheDocument()
  })

  test('文本工具栏打开大编辑器并同步回原节点', async () => {
    const user = userEvent.setup()
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      textNodes: [{
        id: 'ptext_1' as ProductionTextNode['id'],
        name: '镜头说明',
        text: '原始文本',
        createdAt: 1,
        updatedAt: 1,
      }],
    })
    renderView(session, entityStore, fakeApi(() => []))

    const node = await screen.findByTestId('flow-text-node-ptext_1')
    expect(within(node).getByTestId('text-reference-picker-ptext_1').querySelectorAll('svg')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('rf-select-text:ptext_1'))
    const toolbar = within(node).getByTestId('flow-text-node-ptext_1-toolbar')
    const expand = within(toolbar).getByTestId('text-expand-ptext_1')
    await user.click(expand)

    const dialog = screen.getByRole('dialog', { name: '镜头说明' })
    const editor = within(dialog).getByRole('textbox', { name: '文本内容' })
    expect(editor).toHaveValue('原始文本')
    await waitFor(() => expect(editor).toHaveFocus())
    fireEvent.change(editor, { target: { value: '更新后的文本' } })
    fireEvent.keyDown(editor, { key: 'Escape' })
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(expand).toHaveFocus())
    expect(within(node).getByTestId('text-node-content-ptext_1')).toHaveValue('更新后的文本')
    expect(session.getProductionRoll(roll.id)?.textNodes?.[0]?.text).toBe('更新后的文本')

    await user.keyboard('{Enter}')
    const reopened = screen.getByRole('dialog', { name: '镜头说明' })
    await user.click(within(reopened).getByRole('button', { name: '关闭预览' }))
    await waitFor(() => expect(reopened).not.toBeInTheDocument())
    expect(expand).not.toHaveFocus()
  })
})

describe('ProductionView 摄影棚与视频', () => {
  test('媒体库视频导入失败后可用原选择重试，成功后创建可播放的视频卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    let failures = 1
    vi.stubGlobal('fetch', async (input: string) => {
      if (input === '/api/media-library?kind=all') return json({ directories: [], entries: [{
        id: 'take', dramaId: 'drama_test', dramaName: '雾港', title: '码头预演', kind: 'video', directoryIds: [],
        members: [{ assetId: 'asset_take' }],
      }] })
      if (input === '/api/dramas/drama_test/media-library/import') {
        if (failures-- > 0) return json({}, 500)
        return json({ assetId: 'asset_take', kind: 'video' })
      }
      return json({}, 404)
    })
    renderView(session, entityStore)

    await chooseProductionAddAction('library')
    const dialog = await screen.findByRole('dialog', { name: '从媒体库导入' })
    const confirm = within(dialog).getByRole('button', { name: '添加到画布' })
    fireEvent.click(await within(dialog).findByRole('button', { name: /码头预演/ }))
    fireEvent.click(confirm)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('无法导入此素材')
    expect(session.getProductionRoll(roll.id)?.videoNodes).toBeUndefined()

    fireEvent.click(confirm)
    const video = await screen.findByLabelText('码头预演')
    expect(video).toHaveAttribute('src', '/api/assets/asset_take')
    expect(video).toHaveAttribute('controls')
    expect(session.getProductionRoll(roll.id)?.videoNodes).toHaveLength(1)
  })

  test('从媒体库选择套图中的一张，只在当前胶片创建已持久化的图片卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const other = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    const fetchMedia = vi.fn<typeof fetch>(async (input) => input === '/api/media-library?kind=all'
      ? json({ directories: [{ id: 'sets', name: '外景' }], entries: [{
        id: 'station', dramaId: 'source', dramaName: '雾港', title: '旧车站', kind: 'image', directoryIds: ['sets'],
        members: [{ assetId: 'main', role: 'main' }, { assetId: 'top', role: 'top_view' }],
      }] })
      : json({ assetId: 'local_top', kind: 'image' }))
    vi.stubGlobal('fetch', fetchMedia)
    renderView(session, entityStore)

    await chooseProductionAddAction('library')
    const dialog = await screen.findByRole('dialog', { name: '从媒体库导入' })
    const top = await within(dialog).findByRole('button', { name: /旧车站.*俯视图/ })
    expect(top.querySelector('img')).toHaveAttribute('src', '/api/dramas/source/assets/top')
    fireEvent.click(top)
    fireEvent.click(within(dialog).getByRole('button', { name: '添加到画布' }))

    await waitFor(() => expect(session.getProductionRoll(roll.id)?.imageNodes).toEqual([
      expect.objectContaining({ name: '旧车站 · 俯视图', imageAssetId: 'local_top', imageVersionAssetIds: ['local_top'] }),
    ]))
    const node = session.getProductionRoll(roll.id)?.imageNodes?.[0]
    expect(await screen.findByTestId(`flow-image-node-${node?.id}`)).toBeInTheDocument()
    expect(session.getProductionRoll(other.id)?.imageNodes).toBeUndefined()
    const request = fetchMedia.mock.calls.find(([input]) => input === '/api/dramas/drama_test/media-library/import')
    expect(request?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ entryId: 'station', assetId: 'top' })
  })

  test('添加摄影棚场景后定位卡片，重复选择时找回同一张卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const stageId = 'stage_hall'
    const fetchScenes = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(input).toBe('/api/dramas/drama_test/scenes3d')
      return json({
        scenes: [{
          id: stageId, dramaId: 'drama_test', name: '大厅预演', scope: 'drama',
          revision: 1, createdAt: 1, updatedAt: 2,
        }],
      })
    })
    try {
      renderView(session, entityStore)
      await chooseProductionAddAction('stage')
      fireEvent.click(await screen.findByRole('button', { name: '大厅预演' }))
      const card = await screen.findByTestId('flow-stage-node-stage_hall')
      expect(card.querySelector('img')).toHaveAttribute('src', '/api/dramas/drama_test/scenes3d/stage_hall/cover')
      fireEvent.error(card.querySelector('img')!)
      expect(card.querySelector('img')).toHaveAttribute('src', '/production/studio-scene.svg')
      const shoot = screen.getByTestId(`flow-shoot-node-${roll.id}`)
      expect(card).toHaveStyle({ width: shoot.style.width })
      expect(within(card).getByTestId('flow-stage-preview-stage_hall')).toHaveClass('aspect-video')
      const stageX = Number(screen.getByTestId('rf-node-stage:stage_hall').getAttribute('data-x'))
      const rollX = Number(screen.getByTestId('rf-node-roll').getAttribute('data-x'))
      expect(rollX - stageX).toBeGreaterThan(569)
      expect(within(card).getByRole('button', { name: '打开大厅预演' })).toHaveClass(
        'opacity-0',
        'group-hover/flow:opacity-100',
        'focus-visible:opacity-100',
      )
      await waitFor(() => expect(xyflowMocks.fitView).toHaveBeenCalledWith(
        expect.objectContaining({ nodes: [{ id: 'stage:stage_hall' }] }),
      ))
      xyflowMocks.fitView.mockClear()
      await chooseProductionAddAction('stage')
      fireEvent.click(await screen.findByRole('button', { name: '大厅预演 定位卡片' }))
      await waitFor(() => expect(xyflowMocks.fitView).toHaveBeenCalledWith(
        expect.objectContaining({ nodes: [{ id: 'stage:stage_hall' }] }),
      ))
      expect(session.getProductionRoll(roll.id)?.stageNodes).toHaveLength(1)
      fireEvent.click(within(card).getByRole('button', { name: '打开大厅预演' }))
      expect(location.hash).toBe(`#/dramas/drama_test/stage/stage_hall?episode=episode_001&scene=scene_001&roll=${roll.id}`)
    } finally {
      fetchScenes.mockRestore()
    }
  })

  test('通过同一个上传按钮选择视频后，只在当前胶片显示可播放卡片', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const other = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    const upload = vi.fn(async () => ({ assetId: 'asset_video' }))
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    const file = new File(['clip'], 'take.webm', { type: 'video/webm' })
    const toolbar = await screen.findByTestId('production-toolbar')
    await chooseProductionAddAction('upload-video')
    const picker = within(toolbar).getByTestId('production-upload-media-input')
    expect(toolbar.querySelectorAll('input[type="file"]')).toHaveLength(1)
    expect(picker.getAttribute('accept')?.split(',')).toEqual(
      expect.arrayContaining(['video/*', '.mov', '.mkv']),
    )
    fireEvent.change(picker, { target: { files: [file] } })
    await waitFor(() => expect(upload).toHaveBeenCalledWith(file, 'production_video'))
    const player = await screen.findByLabelText('take.webm')
    expect(player).toHaveAttribute('src', '/api/assets/asset_video')
    expect(player).toHaveAttribute('controls')

    fireEvent.click(screen.getByTestId(`roll-select-${other.id}`))
    expect(screen.queryByLabelText('take.webm')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId(`roll-select-${roll.id}`))
    expect(await screen.findByLabelText('take.webm')).toBeInTheDocument()
  })

  test('上传菜单不显示格式说明，并按扩展名识别更多媒体格式', async () => {
    const { session, entityStore } = makeWorld()
    addRoll(session, { sceneId: 'scene_001' as SceneId })
    const upload = vi.fn<AppRuntime['assetStore']['upload']>(async () => ({ assetId: 'asset_mkv' }))
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    const toolbar = await screen.findByTestId('production-toolbar')
    fireEvent.click(within(toolbar).getByRole('button', { name: '上传文件' }))
    expect(screen.getByTestId('production-upload-image')).toHaveTextContent('图片')
    expect(screen.getByTestId('production-upload-video')).toHaveTextContent('视频')
    expect(screen.queryByText('JPG / PNG')).not.toBeInTheDocument()
    expect(screen.queryByText('MP4 / WebM')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('production-upload-video'))
    const picker = within(toolbar).getByTestId('production-upload-media-input')
    fireEvent.change(picker, { target: { files: [new File(['clip'], 'take.mkv')] } })
    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(1)
      const [file, type] = upload.mock.calls[0] ?? []
      expect(type).toBe('production_video')
      expect(file).toMatchObject({ name: 'take.mkv', type: 'video/x-matroska' })
    })
  })

  test('选择其他类型的文件时显示格式 Alert，关闭后仍可上传', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    const upload = vi.fn(async () => ({ assetId: 'asset_supported' }))
    renderView(session, entityStore, { fetchFn: fakeApi(() => []).fetchFn, upload })

    const picker = await screen.findByTestId('production-upload-media-input')
    const unsupported = new File(['document'], 'renamed.jpg', { type: 'application/pdf' })
    fireEvent.change(picker, { target: { files: [unsupported] } })
    const alert = await screen.findByRole('alertdialog', { name: '文件类型不符合要求' })
    expect(alert).toHaveAccessibleDescription('请选择图片或视频文件。')
    expect(upload).not.toHaveBeenCalled()
    expect(session.getProductionRoll(roll.id)?.imageNodes).toBeUndefined()
    expect(session.getProductionRoll(roll.id)?.videoNodes).toBeUndefined()
    fireEvent.click(within(alert).getByRole('button', { name: '确认' }))
    await waitFor(() => expect(alert).not.toBeInTheDocument())

    const image = new File(['picture'], 'photo.png', { type: 'image/png' })
    fireEvent.change(picker, { target: { files: [image] } })
    await waitFor(() => expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(1))
  })
})

describe('ProductionView 图片节点自动参考', () => {
  function readyImageWorld(options: { mixedReferences?: boolean } = {}) {
    const { session, entityStore } = makeWorld()
    const set = entityStore.getSet('set_001')!
    entityStore.upsertSet({ ...set, imageAssetId: 'asset_loc' })
    const character = entityStore.getCharacter('character_001')!
    entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_avatar' })
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      referenceMode: 'manual',
      aspectRatio: '16:9',
      imageNodes: [
        { id: 'pimage_1' as ProductionImageNode['id'], prompt: '', name: '红色雨伞', imageAssetId: 'asset_extra_1', createdAt: 1, updatedAt: 1 },
        { id: 'pimage_2' as ProductionImageNode['id'], prompt: '', createdAt: 2, updatedAt: 2 },
        { id: 'pimage_3' as ProductionImageNode['id'], prompt: '', imageAssetId: 'asset_avatar', createdAt: 3, updatedAt: 3 },
        { id: 'pimage_4' as ProductionImageNode['id'], prompt: '', name: '码头细节', imageAssetId: 'asset_extra_2', createdAt: 4, updatedAt: 4 },
      ],
    })
    const shot = upsertProductionShot(session, {
      rollId: roll.id, imageAssetId: 'asset_first_frame', durationMs: 5000,
    })
    return { session, entityStore, roll, shot, providers: videoProvidersWithReferences(options) }
  }

  test('启用图片手动连线并保留固定参考线', async () => {
    const { session, entityStore, roll } = readyImageWorld()
    renderView(session, entityStore)

    expect(await screen.findByTestId('react-flow')).toHaveAttribute('data-nodes-connectable', 'true')
    expect(screen.getByTestId('rf-node-image:pimage_1')).toHaveAttribute('data-connectable', 'true')
    expect(screen.getByTestId('rf-node-image:pimage_2')).toHaveAttribute('data-connectable', 'true')
    expect(screen.getByTestId('rf-node-set:set_001')).toHaveAttribute(
      'data-connectable',
      'true',
    )
    expect(screen.getByTestId('rf-node-character:character_001')).toHaveAttribute(
      'data-connectable',
      'true',
    )
    expect(screen.getByTestId('rf-node-roll')).toHaveAttribute('data-connectable', 'true')
    expect(screen.getByTestId('rf-node-shoot')).toHaveAttribute('data-connectable', 'true')
    const shootNode = screen.getByTestId('rf-node-shoot')
    expect(screen.getByTestId('shoot-input-label-roll-shoot')).toHaveTextContent(/^镜头1\/1$/)
    expect(within(shootNode).getByTestId('shoot-input-image-shoot')).toBeInTheDocument()
    expect(
      within(within(shootNode).getByTestId('shoot-input-image-shoot')).getByTestId(
        'handle-visual-left',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('rf-edge-image:pimage_1->shoot')).not.toBeInTheDocument()
    expect(screen.queryByTestId('rf-edge-image:pimage_2->shoot')).not.toBeInTheDocument()
    const imageToShoot = screen.getByTestId('rf-connect-image:pimage_1->shoot')
    expect(imageToShoot).toHaveAttribute('data-valid', 'true')
    fireEvent.click(imageToShoot)
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.shootReferenceNodeIds).toEqual([
        'image:pimage_1',
      ]),
    )
    const shootEdge = screen.getByTestId('rf-edge-image:pimage_1->shoot')
    expect(shootEdge).toHaveAttribute('data-target-handle', 'image')
    expect(shootEdge).toHaveAttribute('data-deletable', 'true')
    expect(screen.getByTestId('rf-connect-image:pimage_1->shoot')).toHaveAttribute(
      'data-valid',
      'false',
    )
    expect(screen.getByTestId('rf-connect-character:character_001->shoot')).toHaveAttribute(
      'data-valid',
      'false',
    )
    fireEvent.click(within(shootEdge).getByRole('button', { name: '删除连线' }))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.shootReferenceNodeIds).toEqual([]),
    )
    expect(screen.queryByTestId('rf-edge-image:pimage_1->shoot')).not.toBeInTheDocument()
    expect(screen.getByTestId('rf-edge-roll->shoot')).toHaveAttribute('data-deletable', 'false')
    for (const edgeId of [
      'set:set_001->shoot',
      'character:character_001->shoot',
    ]) {
      const edge = screen.getByTestId(`rf-edge-${edgeId}`)
      expect(edge).toHaveAttribute('data-selectable', 'true')
      expect(edge).toHaveAttribute('data-deletable', 'true')
      expect(within(edge).getByRole('button', { name: '删除连线' })).toBeInTheDocument()
    }
    fireEvent.click(
      within(screen.getByTestId('rf-edge-character:character_001->shoot')).getByRole('button', {
        name: '删除连线',
      }),
    )
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.shootExcludedNodeIds).toEqual([
        'character:character_001',
      ]),
    )
    expect(screen.queryByTestId('rf-edge-character:character_001->shoot')).not.toBeInTheDocument()
    expect(screen.getByTestId('rf-connect-character:character_001->shoot')).toHaveAttribute(
      'data-valid',
      'true',
    )
    fireEvent.click(screen.getByTestId('rf-connect-character:character_001->shoot'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.shootExcludedNodeIds).toEqual([]),
    )
    expect(screen.getByTestId('rf-edge-character:character_001->shoot')).toHaveAttribute(
      'data-target-handle',
      'character',
    )
  })

  test('图片节点提供四类接入点,手动连线可编辑', async () => {
    const { session, entityStore, roll } = readyImageWorld()
    session.upsertProductionRoll({
      ...roll,
      imageNodes: (roll.imageNodes ?? []).map((node) =>
        node.id === 'pimage_2'
          ? {
              ...node,
              referenceNodeIds: ['image:pimage_1', 'character:character_001'],
            }
          : node,
      ),
    })
    renderView(session, entityStore)

    const target = await screen.findByTestId('flow-image-node-pimage_2')
    expect(within(target).getByTestId('image-input-image-pimage_2')).toBeInTheDocument()
    expect(within(target).getByTestId('image-input-character-pimage_2')).toBeInTheDocument()
    expect(within(target).getByTestId('image-input-set-pimage_2')).toBeInTheDocument()
    expect(within(target).getByTestId('image-input-prop-pimage_2')).toBeInTheDocument()
    expect(
      within(within(target).getByTestId('image-input-image-pimage_2')).getByTestId(
        'handle-connection-dot-left',
      ),
    ).toBeInTheDocument()
    expect(
      within(within(target).getByTestId('image-input-character-pimage_2')).getByTestId(
        'handle-connection-dot-left',
      ),
    ).toBeInTheDocument()
    expect(
      within(within(target).getByTestId('image-input-set-pimage_2')).queryByTestId(
        'handle-connection-dot-left',
      ),
    ).not.toBeInTheDocument()

    expect(screen.getByTestId('rf-edge-image:pimage_1->image:pimage_2:image')).toHaveAttribute(
      'data-target-handle',
      'image',
    )
    expect(
      screen.getByTestId('rf-edge-character:character_001->image:pimage_2:character'),
    ).toHaveAttribute('data-deletable', 'true')
    expect(screen.getByTestId('rf-edge-roll->shoot')).toHaveAttribute('data-deletable', 'false')
  })

  test('拍摄端口使用本地类型名称而不是 i18n 键', async () => {
    const { session, entityStore, roll, shot } = readyImageWorld()
    renderView(session, entityStore)
    await screen.findByTestId(`flow-shoot-node-${roll.id}`)

    try {
      await act(async () => {
        await getI18n().changeLanguage('en')
      })
      const rollNode = screen.getByTestId(`flow-roll-node-${roll.id}`)
      expect(within(rollNode).getByText('Shots')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Tool settings' }))
      expect(await screen.findByRole('switch', { name: 'Use shot images as references' })).toBeInTheDocument()
      const label = screen.getByTestId('shoot-input-label-roll-shoot')
      expect(label).toHaveTextContent(/^Shots1\/1$/)
      expect(label).not.toHaveTextContent('production.nodes')
      const shotLabel = screen.getByTestId(`shot-input-label-image-${shot.id}`)
      expect(shotLabel).toHaveTextContent(/^Image0\/9$/)
      expect(shotLabel).not.toHaveTextContent('Reference')
    } finally {
      await act(async () => {
        await getI18n().changeLanguage('zh-CN')
      })
    }
  })

  test('连线点默认隐藏,hover 时浮现并轻微吸附鼠标', async () => {
    const { session, entityStore } = readyImageWorld()
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-image-node-pimage_2')
    const inputPort = within(node).getByTestId('image-input-character-pimage_2')
    const inputHandle = within(inputPort).getByTestId('rf-handle-character')
    const inputVisual = within(inputHandle).getByTestId('handle-visual-left')
    const inputLabel = within(inputPort).getByTestId('image-input-label-character-pimage_2')
    expect(inputPort).toHaveTextContent('角色')
    expect(inputPort).toHaveTextContent('0/')
    expect(inputVisual).toHaveClass(
      'opacity-0',
      'scale-50',
      'group-hover/flow:opacity-100',
      'group-hover/flow:scale-100',
      'translate-x-1',
      'group-hover/flow:translate-x-0',
    )

    const inputRing = inputVisual.querySelector('span')
    expect(inputRing).toHaveClass('rounded-full', 'border-dashed')

    const sourceHandle = within(node).getByTestId('rf-handle-source')
    const sourceVisual = within(sourceHandle).getByTestId('handle-visual-right')
    expect(sourceHandle).toHaveClass('[--flow-port-base-x:-28px]')
    expect(sourceVisual).toHaveClass(
      'opacity-0',
      'group-hover/flow:opacity-100',
      '-translate-x-1',
      'group-hover/flow:translate-x-0',
    )
    expect(sourceVisual.querySelector('svg')).toBeInTheDocument()

    vi.spyOn(inputHandle, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 200,
      left: 100,
      top: 200,
      right: 122,
      bottom: 222,
      width: 22,
      height: 22,
      toJSON: () => ({}),
    } as DOMRect)
    vi.spyOn(sourceHandle, 'getBoundingClientRect').mockReturnValue({
      x: 500,
      y: 400,
      left: 500,
      top: 400,
      right: 524,
      bottom: 424,
      width: 24,
      height: 24,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent.pointerMove(node, { clientX: 112, clientY: 198 })
    expect(Number.parseFloat(inputPort.style.getPropertyValue('--handle-pull-x'))).toBeGreaterThan(
      0,
    )
    expect(Number.parseFloat(inputPort.style.getPropertyValue('--handle-pull-y'))).toBeLessThan(0)
    expect(sourceHandle.style.getPropertyValue('--handle-pull-x')).toBe('0px')
    expect(sourceHandle.style.getPropertyValue('--handle-pull-y')).toBe('0px')
    const pullTransform = 'translate(var(--handle-pull-x, 0px), var(--handle-pull-y, 0px))'
    expect(inputRing?.style.transform).toBe('')
    expect(inputHandle.style.translate).toBe(
      'var(--handle-pull-x, 0px) var(--handle-pull-y, 0px)',
    )
    expect(sourceHandle.style.translate).toBe(
      'calc(var(--flow-port-base-x, 0px) + var(--handle-pull-x, 0px)) var(--handle-pull-y, 0px)',
    )
    expect(inputLabel).toHaveStyle({
      transform: pullTransform,
    })

    fireEvent.mouseLeave(node)
    expect(inputPort.style.getPropertyValue('--handle-pull-x')).toBe('0px')
    expect(inputPort.style.getPropertyValue('--handle-pull-y')).toBe('0px')
    expect(sourceHandle.style.getPropertyValue('--handle-pull-x')).toBe('0px')
    expect(sourceHandle.style.getPropertyValue('--handle-pull-y')).toBe('0px')

    const set = screen.getByTestId('flow-set-set_001')
    expect(within(set).getByTestId('rf-handle-source')).toBeInTheDocument()
  })

  test('磁吸位移过渡结束后重新测量连接点', async () => {
    const { session, entityStore } = readyImageWorld()
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-image-node-pimage_2')
    const inputHandle = within(node).getByTestId('rf-handle-character')
    const inputPort = within(node).getByTestId('image-input-character-pimage_2')
    xyflowMocks.updateNodeInternals.mockClear()

    const handleTransitionEnd = new Event('transitionend', { bubbles: true })
    Object.defineProperty(handleTransitionEnd, 'propertyName', { value: 'translate' })
    fireEvent(inputHandle, handleTransitionEnd)
    expect(xyflowMocks.updateNodeInternals).toHaveBeenCalledWith('image:pimage_2')

    xyflowMocks.updateNodeInternals.mockClear()
    const portTransitionEnd = new Event('transitionend', { bubbles: true })
    Object.defineProperty(portTransitionEnd, 'propertyName', { value: 'translate' })
    fireEvent(inputPort, portTransitionEnd)
    expect(xyflowMocks.updateNodeInternals).not.toHaveBeenCalled()
  })

  test('选中节点不会展开连接点', async () => {
    const { session, entityStore } = readyImageWorld()
    renderView(session, entityStore)

    const node = await screen.findByTestId('flow-image-node-pimage_2')
    const sourceHandle = within(node).getByTestId('rf-handle-source')
    fireEvent.click(screen.getByTestId('rf-select-image:pimage_2'))

    await waitFor(() => expect(node).toHaveAttribute('data-flow-expanded', 'false'))
    expect(sourceHandle).toHaveClass('w-0.5!', '[--flow-port-base-x:-28px]')
    expect(sourceHandle.className).not.toContain('group-data-[flow-expanded=true]/flow:w-6!')
  })

  test('拍摄节点选中后多类型入口仍随指针离开隐藏', async () => {
    const { session, entityStore, roll } = readyImageWorld()
    renderView(session, entityStore)

    const node = await screen.findByTestId(`flow-shoot-node-${roll.id}`)
    const label = screen.getByTestId('shoot-input-label-image-shoot')
    fireEvent.click(screen.getByTestId('rf-select-shoot'))

    await waitFor(() => expect(node).toHaveAttribute('data-flow-expanded', 'false'))
    expect(label).toHaveClass('translate-x-1', 'opacity-0')

    fireEvent.mouseEnter(node)
    expect(node).toHaveAttribute('data-flow-expanded', 'true')

    fireEvent.mouseLeave(node)
    await waitFor(() => expect(node).toHaveAttribute('data-flow-expanded', 'false'))
    expect(label).toHaveClass('translate-x-1', 'opacity-0')
  })

  test('多类型入口未聚焦时汇到边线同一点,聚焦后回到各自类型位置', async () => {
    const { session, entityStore } = readyImageWorld()
    renderView(session, entityStore)

    const image = await screen.findByTestId('flow-image-node-pimage_2')
    const imageOffsets = ['text', 'image', 'character', 'set', 'prop'].map((kind) =>
      Number.parseFloat(
        within(image).getByTestId(`image-input-${kind}-pimage_2`).style.getPropertyValue(
          '--port-collapse-y',
        ),
      ),
    )
    expect(imageOffsets).toEqual([68, 34, 0, -34, -68])
    for (const kind of ['text', 'image', 'character', 'set', 'prop']) {
      expect(within(image).getByTestId(`image-input-${kind}-pimage_2`)).toHaveClass(
        'group-data-[flow-expanded=false]/flow:[transform:translateY(var(--port-collapse-y,0px))]',
      )
    }
    expect(image).toHaveAttribute('data-flow-expanded', 'false')
    fireEvent.mouseEnter(image)
    expect(image).toHaveAttribute('data-flow-expanded', 'true')

    const shoot = screen.getByTestId('rf-node-shoot')
    const shootOffsets = ['roll', 'image', 'character', 'set'].map((kind) =>
      Number.parseFloat(
        within(shoot).getByTestId(`shoot-input-${kind}-shoot`).style.getPropertyValue(
          '--port-collapse-y',
        ),
      ),
    )
    expect(shootOffsets).toEqual([51, 17, -17, -51])
  })

  test('靠近卡片 28px 内显示连线点,离开 44px 才隐藏', async () => {
    const { session, entityStore } = readyImageWorld()
    renderView(session, entityStore)
    const canvas = await screen.findByTestId('production-flow')
    await screen.findByTestId('flow-image-node-pimage_2')
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(performance.now() + 1000)
      return 1
    })
    const image = screen.getByTestId('rf-node-image:pimage_2')
    const character = screen.getByTestId('rf-node-character:character_001')
    const rect = {
      x: 100,
      y: 100,
      left: 100,
      top: 100,
      right: 420,
      bottom: 420,
      width: 320,
      height: 320,
      toJSON: () => ({}),
    } as DOMRect
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(rect)
    vi.spyOn(character, 'getBoundingClientRect').mockReturnValue({
      ...rect,
      left: 800,
      right: 1120,
      x: 800,
    })
    for (const element of canvas.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')) {
      if (element === image || element === character) continue
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
        x: 2000,
        y: 2000,
        left: 2000,
        top: 2000,
        right: 2200,
        bottom: 2200,
        width: 200,
        height: 200,
        toJSON: () => ({}),
      } as DOMRect)
    }
    expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
      'data-flow-expanded',
      'false',
    )
    act(() => {
      fireEvent.pointerMove(canvas, { clientX: 72, clientY: 200, pointerType: 'mouse' })
    })
    await waitFor(() =>
      expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
        'data-flow-near',
        'true',
      ),
    )
    expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
      'data-flow-expanded',
      'true',
    )
    const sourceHandle = within(screen.getByTestId('flow-image-node-pimage_2')).getByTestId(
      'rf-handle-source',
    )
    expect(sourceHandle).toHaveClass('w-6!', '[--flow-port-base-x:0px]')
    const visual = within(screen.getByTestId('image-input-character-pimage_2')).getByTestId(
      'handle-visual-left',
    )
    expect(visual).toHaveClass('opacity-100', 'scale-100')
    expect(screen.getByTestId('flow-character-character_001')).toHaveAttribute(
      'data-flow-near',
      'false',
    )

    act(() => {
      fireEvent.pointerMove(canvas, { clientX: 55, clientY: 200, pointerType: 'mouse' })
    })
    await waitFor(() =>
      expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
        'data-flow-near',
        'true',
      ),
    )
    fireEvent.pointerLeave(canvas)
    await waitFor(() =>
      expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
        'data-flow-near',
        'false',
      ),
    )
    expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
      'data-flow-expanded',
      'false',
    )
    expect(sourceHandle).toHaveClass('w-0.5!', '[--flow-port-base-x:-28px]')
    expect(screen.getByTestId('flow-roll-node-' + session.getProductionRollsByScene('scene_001' as SceneId)[0]!.id)).toHaveAttribute(
      'data-flow-near',
      'false',
    )
  })

  test('拖拽连线期间保持连接端口可见,结束后恢复距离检测', async () => {
    const { session, entityStore } = readyImageWorld()
    renderView(session, entityStore)
    const canvas = await screen.findByTestId('production-flow')
    const image = screen.getByTestId('rf-node-image:pimage_2')
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 100,
      left: 100,
      top: 100,
      right: 420,
      bottom: 420,
      width: 320,
      height: 320,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent.click(screen.getByTestId('rf-connect-start'))
    await waitFor(() =>
      expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
        'data-flow-near',
        'true',
      ),
    )
    expect(screen.getByTestId('flow-character-character_001')).toHaveAttribute(
      'data-flow-near',
      'true',
    )
    fireEvent.pointerLeave(canvas)
    expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
      'data-flow-near',
      'true',
    )
    fireEvent.click(screen.getByTestId('rf-connect-end'))
    await waitFor(() =>
      expect(screen.getByTestId('flow-image-node-pimage_2')).toHaveAttribute(
        'data-flow-near',
        'false',
      ),
    )
  })

  test('拖拽角色到图片端口会写入参考来源,并可删除该连线', async () => {
    const { session, entityStore, roll } = readyImageWorld()
    renderView(session, entityStore)

    const connect = await screen.findByTestId(
      'rf-connect-character:character_001->image:pimage_2',
    )
    expect(connect).toHaveAttribute('data-valid', 'true')
    fireEvent.click(connect)

    await waitFor(() =>
      expect(
        session.getProductionRoll(roll.id)?.imageNodes?.find((node) => node.id === 'pimage_2')
          ?.referenceNodeIds,
      ).toEqual(['character:character_001']),
    )
    const edge = screen.getByTestId(
      'rf-edge-character:character_001->image:pimage_2:character',
    )
    expect(edge).toHaveAttribute('data-target-handle', 'character')
    expect(edge).toHaveAttribute('data-selectable', 'true')
    expect(edge).toHaveAttribute('data-deletable', 'true')

    fireEvent.click(within(edge).getByTestId(
      'rf-delete-character:character_001->image:pimage_2:character',
    ))
    await waitFor(() =>
      expect(
        session.getProductionRoll(roll.id)?.imageNodes?.find((node) => node.id === 'pimage_2')
          ?.referenceNodeIds,
      ).toEqual([]),
    )
    expect(
      screen.queryByTestId('rf-edge-character:character_001->image:pimage_2:character'),
    ).not.toBeInTheDocument()
  })

  test('类型不匹配、自连和重复连线都不会写入参考来源', async () => {
    const { session, entityStore, roll } = readyImageWorld()
    renderView(session, entityStore)

    const mismatch = await screen.findByTestId(
      'rf-connect-mismatch-character:character_001->image:pimage_2',
    )
    fireEvent.click(mismatch)
    fireEvent.click(screen.getByTestId('rf-connect-image:pimage_2->image:pimage_2'))
    await waitFor(() =>
      expect(
        session.getProductionRoll(roll.id)?.imageNodes?.find((node) => node.id === 'pimage_2')
          ?.referenceNodeIds,
      ).toBeUndefined(),
    )

    const connect = screen.getByTestId('rf-connect-character:character_001->image:pimage_2')
    fireEvent.click(connect)
    await waitFor(() =>
      expect(screen.getByTestId('rf-connect-character:character_001->image:pimage_2')).toHaveAttribute(
        'data-valid',
        'false',
      ),
    )
    fireEvent.click(screen.getByTestId('rf-connect-character:character_001->image:pimage_2'))
    expect(
      session.getProductionRoll(roll.id)?.imageNodes?.find((node) => node.id === 'pimage_2')
        ?.referenceNodeIds,
    ).toEqual(['character:character_001'])
  })

  test('已连线的图片参考显示在生图卡片上', async () => {
    const { session, entityStore, roll } = readyImageWorld()
    session.upsertProductionRoll({
      ...roll,
      imageNodes: (roll.imageNodes ?? []).map((node) =>
        node.id === 'pimage_2'
          ? { ...node, referenceNodeIds: ['image:pimage_1'] }
          : node,
      ),
    })
    renderView(session, entityStore, fakeApi(() => []))

    const target = await screen.findByTestId('flow-image-node-pimage_2')
    expect(within(target).queryByTestId('image-reference-picker-pimage_2')).not.toBeInTheDocument()
    expect(within(target).getByTestId('image-reference-chips-pimage_2')).toHaveTextContent(
      '红色雨伞',
    )
    expect(
      session.getProductionRoll(roll.id)?.imageNodes?.find((node) => node.id === 'pimage_2')
        ?.referenceNodeIds,
    ).toEqual(['image:pimage_1'])
  })

  test('图片卡片显式连到拍摄节点后参与视频开拍', async () => {
    const { session, entityStore, roll, providers } = readyImageWorld()
    session.upsertProductionRoll({
      ...roll,
      shootReferenceNodeIds: ['image:pimage_4'],
    })
    const api = fakeApi(() => [], providers, 10)
    renderView(session, entityStore, api)
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/video-gen/jobs'))).toBe(true))
    const videoRequest = api.calls.find((call) => call.url.endsWith('/video-gen/jobs'))?.body
    expect(videoRequest?.referenceImageAssetIds).toEqual(['asset_loc', 'asset_avatar', 'asset_extra_2'])
    expect((videoRequest?.brief as { references: string[] }).references).toEqual([
      '布景「旧货码头」堪景图', '角色「林萧」形象图', '图片「码头细节」',
    ])
    expect(videoRequest?.storyboardAssetIds).toEqual(['asset_first_frame'])
  })

  test('文本连线追加视频提示词,断开的素材不参与开拍检查与请求', async () => {
    const { session, entityStore, roll, providers } = readyImageWorld()
    const character = entityStore.getCharacter('character_001')!
    entityStore.upsertCharacter({ ...character, avatarAssetId: undefined })
    session.upsertProductionRoll({
      ...roll,
      textNodes: [
        {
          id: 'ptext_1' as ProductionTextNode['id'],
          text: '镜头缓慢推进,雨水打在玻璃上',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      shootReferenceNodeIds: ['text:ptext_1'],
      shootExcludedNodeIds: ['character:character_001'],
    })
    const api = fakeApi(() => [], providers, 10)
    renderView(session, entityStore, api)

    expect(await screen.findByTestId(`flow-shoot-ready-${roll.id}`)).toBeInTheDocument()
    expect(screen.getByTestId('rf-edge-text:ptext_1->shoot')).toHaveAttribute(
      'data-target-handle',
      'text',
    )
    expect(screen.queryByTestId('rf-edge-character:character_001->shoot')).not.toBeInTheDocument()

    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() =>
      expect(api.calls.some((call) => call.url.endsWith('/video-gen/jobs'))).toBe(true),
    )
    const videoRequest = api.calls.find((call) => call.url.endsWith('/video-gen/jobs'))?.body
    expect(videoRequest?.prompt).toContain('镜头缓慢推进,雨水打在玻璃上')
    expect(videoRequest?.referenceImageAssetIds).toEqual(['asset_loc'])
    expect((videoRequest?.brief as { characters?: unknown[] }).characters).toEqual([])
  })

  test('开拍把分镜图组和外观参考一起交给服务端', async () => {
    const { session, entityStore, roll, providers } = readyImageWorld({ mixedReferences: false })
    const api = fakeApi(() => [], providers, 10)
    renderView(session, entityStore, api)
    await screen.findByTestId(`flow-shoot-ready-${roll.id}`)
    fireEvent.click(screen.getByTestId(`flow-shoot-${roll.id}`))
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith('/video-gen/jobs'))).toBe(true))
    const request = api.calls.find((call) => call.url.endsWith('/video-gen/jobs'))?.body
    expect(request?.referenceImageAssetIds).toEqual(['asset_loc', 'asset_avatar'])
    expect(request?.storyboardAssetIds).toEqual(['asset_first_frame'])
    expect(request).not.toHaveProperty('firstFrameAssetId')
    expect(request?.timeline).toEqual([expect.not.objectContaining({ keyframeAssetId: expect.any(String) })])
  })
})

describe('ProductionView 画布交互', () => {
  function readyCanvas() {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [
        {
          id: 'pimage_a' as ProductionImageNode['id'],
          prompt: '',
          name: '卡片 A',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'pimage_b' as ProductionImageNode['id'],
          prompt: '',
          name: '卡片 B',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    })
    return { session, entityStore, roll }
  }

  test('成片列表加载完成时复用已测量的画布节点', async () => {
    const { session, entityStore, roll } = readyCanvas()
    const api = fakeApi(() => [sceneJob({})])
    let release!: () => void
    const pending = new Promise<void>((resolve) => { release = resolve })
    const fetchFn: typeof fetch = async (...args) => {
      if (String(args[0]).includes('/video-gen/jobs?')) await pending
      return api.fetchFn(...args)
    }
    renderView(session, entityStore, { fetchFn })

    const nodeId = 'image:pimage_a'
    const dimensions = { width: 288, height: 240 }
    const [, onNodesChange] = xyflowMocks.canvasCommit.mock.lastCall!
    act(() => onNodesChange?.([{ id: nodeId, type: 'dimensions', dimensions }]))
    const measured = xyflowMocks.canvasCommit.mock.lastCall![0].find((node) => node.id === nodeId)
    expect(measured?.measured).toEqual(dimensions)
    xyflowMocks.canvasCommit.mockClear()

    await act(async () => { release() })
    expect(await screen.findByTestId(`flow-video-${roll.id}`)).toBeInTheDocument()
    for (const [nodes] of xyflowMocks.canvasCommit.mock.calls) {
      expect(nodes.find((node) => node.id === nodeId)).toBe(measured)
    }
  })

  test('卷内更新保留节点尺寸，换场时首帧只提交新场的节点', () => {
    const { session, entityStore, roll } = readyCanvas()
    const otherImage = { ...roll.imageNodes![0]!, id: 'pimage_other' as ProductionImageNode['id'] }
    addRoll(session, { sceneId: 'scene_002' as SceneId, imageNodes: [otherImage] })
    renderView(session, entityStore)

    const nodeId = 'image:pimage_a'
    const dimensions = { width: 288, height: 240 }
    const [, onNodesChange] = xyflowMocks.canvasCommit.mock.lastCall!
    act(() => onNodesChange?.([{ id: nodeId, type: 'dimensions', dimensions }]))
    expect(xyflowMocks.canvasCommit.mock.lastCall![0].find((node) => node.id === nodeId)?.measured)
      .toEqual(dimensions)

    const extraImage = { ...otherImage, id: 'pimage_added' as ProductionImageNode['id'] }
    act(() => session.upsertProductionRoll({ ...roll, imageNodes: [...roll.imageNodes!, extraImage] }))
    expect(screen.getByTestId('rf-node-image:pimage_added')).toBeInTheDocument()
    expect.soft(xyflowMocks.canvasCommit.mock.lastCall![0].find((node) => node.id === nodeId)?.measured)
      .toEqual(dimensions)

    xyflowMocks.canvasCommit.mockClear()
    fireEvent.click(screen.getByTestId('scene-rail-item-scene_002'))
    const firstNodes = xyflowMocks.canvasCommit.mock.calls[0]![0]
    expect(firstNodes.filter((node) => node.type === 'image').map((node) => node.id))
      .toEqual(['image:pimage_other'])
  })

  test('左键拖拽框选、空格/中键平移,滚轮平移,捏合或 Ctrl/Cmd 滚轮缩放', async () => {
    const { session, entityStore } = readyCanvas()
    renderView(session, entityStore)

    const flow = await screen.findByTestId('react-flow')
    expect(flow).toHaveAttribute('data-selection-on-drag', 'true')
    expect(flow).toHaveAttribute('data-selection-mode', 'partial')
    expect(JSON.parse(flow.dataset.panOnDrag ?? 'null')).toEqual([1])
    expect(flow).toHaveAttribute('data-pan-on-scroll', 'true')
    fireEvent.keyDown(window, { code: 'Space' })
    expect(JSON.parse(flow.dataset.panOnDrag ?? 'null')).toEqual([0, 1])
    fireEvent.keyUp(window, { code: 'Space' })
    expect(JSON.parse(flow.dataset.panOnDrag ?? 'null')).toEqual([1])
    expect(flow).toHaveAttribute('data-zoom-on-pinch', 'true')
    expect(flow).toHaveAttribute('data-zoom-on-scroll', 'true')
    expect(JSON.parse(flow.dataset.deleteKey ?? 'null')).toEqual(['Delete', 'Backspace'])
  })

  test('左下角缩放胶囊复用编辑器控件并控制画布缩放', async () => {
    const { session, entityStore } = readyCanvas()
    renderView(session, entityStore)

    const controls = await screen.findByTestId('production-canvas-zoom-controls')
    expect(controls).toHaveClass('rounded-full', 'border-border/60', 'bg-background/70')
    const zoom = within(controls).getByTestId('production-canvas-zoom')
    expect(zoom).toHaveTextContent('100%')

    fireEvent.click(within(controls).getByTestId('production-canvas-zoom-in'))
    expect(xyflowMocks.zoomTo).toHaveBeenCalledWith(1.25, { duration: 160 })

    fireEvent.click(zoom)
    fireEvent.click(await screen.findByRole('menuitem', { name: '缩放到 50%' }))
    expect(xyflowMocks.zoomTo).toHaveBeenCalledWith(0.5, { duration: 160 })
    expect(screen.queryByRole('menuitem', { name: '缩放到 200%' })).not.toBeInTheDocument()

    fireEvent.click(within(controls).getByTestId('production-canvas-zoom-fit'))
    expect(xyflowMocks.fitView).toHaveBeenCalledWith({ padding: 0.16, duration: 220 })
    fireEvent.keyDown(window, { key: '!', code: 'Digit1', shiftKey: true })
    expect(xyflowMocks.fitView).toHaveBeenCalledTimes(2)
  })

  test('右键节点先选中该节点,菜单可删除卡片', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const node = await screen.findByTestId('rf-node-image:pimage_a')
    fireEvent.click(within(node).getByTestId('rf-context-node-image:pimage_a'))

    const menu = await screen.findByTestId('production-context-menu')
    const deleteItem = within(menu).getByTestId('production-context-delete-node')
    expect(within(menu).getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(deleteItem).toHaveClass('hover:text-destructive', 'focus-visible:text-destructive')
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument()
    expect(deleteItem).toHaveTextContent('删除卡片')
    expect(screen.queryByTestId('production-selection-status')).not.toBeInTheDocument()
    expect(node).toHaveAttribute('data-selected', 'true')

    fireEvent.click(deleteItem)
    await waitFor(() =>
      expect(
        session.getProductionRoll(roll.id)?.imageNodes?.some((item) => item.id === 'pimage_a'),
      ).toBe(false),
    )
  })

  test('Delete/Backspace 删除回调移除当前节点', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-delete-node-image:pimage_b'))
    await waitFor(() =>
      expect(
        session.getProductionRoll(roll.id)?.imageNodes?.some((item) => item.id === 'pimage_b'),
      ).toBe(false),
    )
  })

  test('右键空白处可在指针位置添加文本节点', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-pane-context'))
    fireEvent.click(await screen.findByTestId('production-context-add-text'))

    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)
      expect(latest?.textNodes).toHaveLength(1)
      const text = latest?.textNodes?.[0]!
      expect(latest?.nodePositions?.[`text:${text.id}`]).toEqual({ x: 100, y: 50 })
    })
  })

  test('右键菜单可选择角色、道具和布景,并把卡片放到指针位置', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-pane-context'))
    const menu = await screen.findByTestId('production-context-menu')
    expect(within(menu).getByTestId('production-context-add-character')).toHaveTextContent(
      '添加角色卡片',
    )
    expect(within(menu).getByTestId('production-context-add-prop')).toHaveTextContent(
      '添加道具卡片',
    )
    expect(within(menu).getByTestId('production-context-add-set')).toHaveTextContent(
      '添加布景卡片',
    )

    fireEvent.click(within(menu).getByTestId('production-context-add-character'))
    const characterPicker = await screen.findByTestId('production-entity-picker')
    expect(characterPicker).toHaveTextContent('角色')
    fireEvent.change(within(characterPicker).getByLabelText('搜索角色'), {
      target: { value: '老周' },
    })
    fireEvent.click(
      within(characterPicker).getByTestId('production-add-option-character:character_002'),
    )
    await screen.findByTestId('rf-node-character:character_002')

    fireEvent.click(screen.getByTestId('rf-pane-context'))
    fireEvent.click(await screen.findByTestId('production-context-add-prop'))
    const propPicker = await screen.findByTestId('production-entity-picker')
    fireEvent.click(within(propPicker).getByTestId('production-add-option-prop:prop_001'))
    await screen.findByTestId('rf-node-prop:prop_001')

    fireEvent.click(screen.getByTestId('rf-pane-context'))
    fireEvent.click(await screen.findByTestId('production-context-add-set'))
    const setPicker = await screen.findByTestId('production-entity-picker')
    fireEvent.click(
      within(setPicker).getByTestId('production-add-option-set:set_002'),
    )
    await screen.findByTestId('rf-node-set:set_002')

    const latest = session.getProductionRoll(roll.id)
    expect(latest?.addedNodeIds).toEqual([
      'character:character_002',
      'prop:prop_001',
      'set:set_002',
    ])
    expect(latest?.nodePositions?.['character:character_002']).toEqual({ x: 100, y: 50 })
    expect(latest?.nodePositions?.['prop:prop_001']).toEqual({ x: 100, y: 50 })
    expect(latest?.nodePositions?.['set:set_002']).toEqual({ x: 100, y: 50 })
  })

  test('Cmd/Ctrl+A 全选,Escape 取消选择', async () => {
    const { session, entityStore } = readyCanvas()
    renderView(session, entityStore)

    const node = await screen.findByTestId('rf-node-image:pimage_a')
    fireEvent.keyDown(window, { key: 'a', metaKey: true })
    expect(node).toHaveAttribute('data-selected', 'true')
    expect(screen.queryByTestId('production-selection-status')).not.toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(node).toHaveAttribute('data-selected', 'false')
  })

  test('多选后整体拖动会为所有选中节点落盘坐标', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const nodeA = await screen.findByTestId('rf-node-image:pimage_a')
    const nodeB = screen.getByTestId('rf-node-image:pimage_b')
    const startA = {
      x: Number(nodeA.getAttribute('data-x')),
      y: Number(nodeA.getAttribute('data-y')),
    }
    const startB = {
      x: Number(nodeB.getAttribute('data-x')),
      y: Number(nodeB.getAttribute('data-y')),
    }
    fireEvent.click(within(nodeA).getByTestId('rf-select-image:pimage_a'))
    fireEvent.click(within(nodeB).getByTestId('rf-select-image:pimage_b'))
    fireEvent.click(screen.getByTestId('rf-drag-selection-stop'))

    await waitFor(() => {
      const positions = session.getProductionRoll(roll.id)?.nodePositions
      expect(positions?.['image:pimage_a']).toEqual({ x: startA.x + 100, y: startA.y + 50 })
      expect(positions?.['image:pimage_b']).toEqual({ x: startB.x + 100, y: startB.y + 50 })
    })
  })

  test.each([
    ['选区', 'rf-selection-context'],
    ['画布空白处', 'rf-pane-context'],
  ])('右键%s时批量删除在末尾且可移除所选节点', async (_target, triggerId) => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const nodeA = await screen.findByTestId('rf-node-image:pimage_a')
    const nodeB = screen.getByTestId('rf-node-image:pimage_b')
    fireEvent.click(within(nodeA).getByTestId('rf-select-image:pimage_a'))
    fireEvent.click(within(nodeB).getByTestId('rf-select-image:pimage_b'))
    fireEvent.click(screen.getByTestId(triggerId))

    const menu = await screen.findByTestId('production-context-menu')
    const deleteItem = within(menu).getByTestId('production-context-delete-selection')
    expect(within(menu).getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument()
    expect(deleteItem).toHaveTextContent('删除所选 2 项')
    fireEvent.click(deleteItem)

    await waitFor(() => {
      expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(0)
    })
  })

  test('右键连线可断开当前卷的可编辑引用', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-context-edge-set:set_001->shoot'))
    const menu = await screen.findByTestId('production-context-menu')
    const deleteItem = within(menu).getByTestId('production-context-delete-edge')
    expect(within(menu).getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument()
    fireEvent.click(deleteItem)

    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.shootExcludedNodeIds).toContain(
        'set:set_001',
      ),
    )
  })

  test('节点菜单可复制并在指针位置粘贴', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const node = await screen.findByTestId('rf-node-image:pimage_a')
    fireEvent.click(within(node).getByTestId('rf-context-node-image:pimage_a'))
    const firstMenu = await screen.findByTestId('production-context-menu')
    expect(within(firstMenu).getByTestId('production-context-copy')).toHaveTextContent('复制')
    expect(within(firstMenu).getByTestId('production-context-duplicate')).toHaveTextContent('创建副本')
    expect(within(firstMenu).getByTestId('production-context-rename')).toHaveTextContent('重命名节点')
    expect(within(firstMenu).queryByTestId('production-context-paste')).not.toBeInTheDocument()
    expect(within(firstMenu).getAllByRole('menuitem').at(-1)).toBe(
      within(firstMenu).getByTestId('production-context-delete-node'),
    )

    fireEvent.click(within(firstMenu).getByTestId('production-context-copy'))
    fireEvent.click(screen.getByTestId('rf-pane-context'))
    const paneMenu = await screen.findByTestId('production-context-menu')
    fireEvent.click(within(paneMenu).getByTestId('production-context-paste'))

    await waitFor(() => {
      expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(3)
    })
    const latest = session.getProductionRoll(roll.id)!
    const pasted = latest.imageNodes!.find(
      (item) => item.id !== 'pimage_a' && item.id !== 'pimage_b',
    )!
    expect(pasted.name).toBe('卡片 A')
    expect(latest.nodePositions?.[`image:${pasted.id}`]).toEqual({ x: 100, y: 50 })
    await waitFor(() => {
      const committed = xyflowMocks.canvasCommit.mock.lastCall?.[0] as Node[] | undefined
      expect(committed?.find((item) => item.id === `image:${pasted.id}`)?.selected).toBe(true)
    })
  })

  test('节点菜单可创建副本，副本相对原位置偏移并被选中', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const node = await screen.findByTestId('rf-node-image:pimage_a')
    const startX = Number(node.getAttribute('data-x'))
    const startY = Number(node.getAttribute('data-y'))
    fireEvent.click(within(node).getByTestId('rf-context-node-image:pimage_a'))
    fireEvent.click(await screen.findByTestId('production-context-duplicate'))

    await waitFor(() => {
      expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(3)
    })
    const latest = session.getProductionRoll(roll.id)!
    const duplicate = latest.imageNodes!.find(
      (item) => item.id !== 'pimage_a' && item.id !== 'pimage_b',
    )!
    expect(latest.nodePositions?.[`image:${duplicate.id}`]).toEqual({
      x: startX + 32,
      y: startY + 32,
    })
    await waitFor(() => {
      const committed = xyflowMocks.canvasCommit.mock.lastCall?.[0] as Node[] | undefined
      expect(committed?.find((item) => item.id === `image:${duplicate.id}`)?.selected).toBe(true)
    })
  })

  test('拍摄节点菜单与快捷键都不执行复制、粘贴、创建副本和重命名', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const image = await screen.findByTestId('rf-node-image:pimage_a')
    fireEvent.click(within(image).getByTestId('rf-context-node-image:pimage_a'))
    fireEvent.click(await screen.findByTestId('production-context-copy'))

    const shoot = await screen.findByTestId('rf-node-shoot')
    fireEvent.click(within(shoot).getByTestId('rf-context-node-shoot'))
    const menu = await screen.findByTestId('production-context-menu')
    expect(within(menu).queryByTestId('production-context-copy')).not.toBeInTheDocument()
    expect(within(menu).queryByTestId('production-context-paste')).not.toBeInTheDocument()
    expect(within(menu).queryByTestId('production-context-duplicate')).not.toBeInTheDocument()
    expect(within(menu).queryByTestId('production-context-rename')).not.toBeInTheDocument()
    expect(within(menu).queryByTestId('production-context-delete-node')).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })

    fireEvent.click(within(shoot).getByTestId('rf-select-shoot'))
    fireEvent.keyDown(window, { key: 'c', metaKey: true })
    fireEvent.keyDown(window, { key: 'd', metaKey: true })
    fireEvent.keyDown(window, { key: 'e', metaKey: true })
    fireEvent.keyDown(window, { key: 'v', metaKey: true })
    expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(2)
    expect(screen.queryByRole('dialog', { name: '重命名节点' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-context-menu')).not.toBeInTheDocument()
  })

  test('多选菜单可批量创建副本，删除保持末尾', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const nodeA = await screen.findByTestId('rf-node-image:pimage_a')
    const nodeB = screen.getByTestId('rf-node-image:pimage_b')
    fireEvent.click(within(nodeA).getByTestId('rf-select-image:pimage_a'))
    fireEvent.click(within(nodeB).getByTestId('rf-select-image:pimage_b'))
    fireEvent.click(screen.getByTestId('rf-selection-context'))

    const menu = await screen.findByTestId('production-context-menu')
    expect(within(menu).getByTestId('production-context-copy')).toBeInTheDocument()
    expect(within(menu).getByTestId('production-context-duplicate')).toBeInTheDocument()
    expect(within(menu).queryByTestId('production-context-rename')).not.toBeInTheDocument()
    expect(within(menu).getAllByRole('menuitem').at(-1)).toBe(
      within(menu).getByTestId('production-context-delete-selection'),
    )
    fireEvent.click(within(menu).getByTestId('production-context-duplicate'))

    await waitFor(() => {
      expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(4)
    })
    const committed = xyflowMocks.canvasCommit.mock.lastCall?.[0] as Node[] | undefined
    expect(committed?.filter((item) => item.selected === true)).toHaveLength(2)
  })

  test('节点菜单可重命名图片与胶片', async () => {
    const { session, entityStore, roll } = readyCanvas()
    renderView(session, entityStore)

    const image = await screen.findByTestId('rf-node-image:pimage_a')
    fireEvent.click(within(image).getByTestId('rf-context-node-image:pimage_a'))
    fireEvent.click(await screen.findByTestId('production-context-rename'))
    const imageDialog = await screen.findByRole('dialog', { name: '重命名节点' })
    const imageInput = within(imageDialog).getByLabelText('图片名称')
    expect(imageInput).toHaveValue('卡片 A')
    fireEvent.change(imageInput, { target: { value: '夜景主图' } })
    fireEvent.click(within(imageDialog).getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(
        session.getProductionRoll(roll.id)?.imageNodes?.find((item) => item.id === 'pimage_a')?.name,
      ).toBe('夜景主图')
    })

    const rollNode = await screen.findByTestId('rf-node-roll')
    fireEvent.click(within(rollNode).getByTestId('rf-context-node-roll'))
    const rollMenu = await screen.findByTestId('production-context-menu')
    expect(within(rollMenu).queryByTestId('production-context-copy')).not.toBeInTheDocument()
    expect(within(rollMenu).queryByTestId('production-context-duplicate')).not.toBeInTheDocument()
    fireEvent.click(within(rollMenu).getByTestId('production-context-rename'))
    const rollDialog = await screen.findByRole('dialog', { name: '重命名节点' })
    const rollInput = within(rollDialog).getByLabelText('胶片名称')
    fireEvent.change(rollInput, { target: { value: '雨夜入口' } })
    fireEvent.click(within(rollDialog).getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(session.getProductionRoll(roll.id)?.name).toBe('雨夜入口')
    })
  })

  test('切换胶片后可粘贴剪贴板中的节点', async () => {
    const { session, entityStore, roll } = readyCanvas()
    const otherRoll = addRoll(session, { sceneId: 'scene_001' as SceneId, order: 1 })
    renderView(session, entityStore)

    const image = await screen.findByTestId('rf-node-image:pimage_a')
    fireEvent.click(within(image).getByTestId('rf-context-node-image:pimage_a'))
    fireEvent.click(await screen.findByTestId('production-context-copy'))

    fireEvent.click(screen.getByTestId(`roll-select-${otherRoll.id}`))
    await waitFor(() => {
      expect(screen.queryByTestId('rf-node-image:pimage_a')).not.toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('rf-pane-context'))
    fireEvent.click(await screen.findByTestId('production-context-paste'))

    await waitFor(() => {
      expect(session.getProductionRoll(otherRoll.id)?.imageNodes).toHaveLength(1)
    })
    expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(2)
  })
})

describe('ProductionView Label 与 Field', () => {
  const imageNode = (
    id = 'pimage_a',
    over: Partial<ProductionImageNode> = {},
  ): ProductionImageNode => ({
    id: id as ProductionImageNode['id'],
    prompt: '',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  })

  const labelNode = (
    id = 'plabel_1',
    over: Partial<ProductionLabelNode> = {},
  ): ProductionLabelNode => ({
    id: id as ProductionLabelNode['id'],
    text: '',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  })

  const fieldNode = (
    id = 'pfield_1',
    over: Partial<ProductionFieldNode> = {},
  ): ProductionFieldNode => ({
    id: id as ProductionFieldNode['id'],
    width: 640,
    height: 420,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  })

  test('工具条创建标签并在画布内联编辑、右键重命名和删除', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    const toolbar = await screen.findByTestId('production-toolbar')
    fireEvent.click(within(toolbar).getByRole('button', { name: '新建生成式卡片' }))
    fireEvent.click(await screen.findByTestId('production-add-label'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.labelNodes).toHaveLength(1),
    )
    const labelId = session.getProductionRoll(roll.id)!.labelNodes![0]!.id
    const input = await screen.findByTestId(`label-input-${labelId}`)
    fireEvent.change(input, { target: { value: '开场灯光' } })
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true })
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.labelNodes?.[0]?.text).toBe('开场灯光'),
    )
    expect(await screen.findByTestId(`label-text-${labelId}`)).toHaveTextContent('开场灯光')

    const labelNode = await screen.findByTestId(`rf-node-label:${labelId}`)
    fireEvent.click(within(labelNode).getByTestId(`rf-context-node-label:${labelId}`))
    const menu = await screen.findByTestId('production-context-menu')
    expect(within(menu).getByTestId('production-context-delete-node')).toHaveTextContent(
      '删除标签',
    )
    fireEvent.click(within(menu).getByTestId('production-context-rename'))
    const dialog = await screen.findByRole('dialog', { name: '重命名节点' })
    const renameInput = within(dialog).getByLabelText('标签文本')
    expect(renameInput).toHaveValue('开场灯光')
    fireEvent.change(renameInput, { target: { value: '终场白' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.labelNodes?.[0]?.text).toBe('终场白'),
    )

    fireEvent.click(await screen.findByTestId(`rf-select-label:${labelId}`))
    fireEvent.click(await screen.findByTestId(`label-delete-${labelId}`))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.labelNodes).toHaveLength(0),
    )
  })

  test('工具条创建分组后可改色、内联重命名并调整尺寸', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    const toolbar = await screen.findByTestId('production-toolbar')
    fireEvent.click(within(toolbar).getByRole('button', { name: '新建生成式卡片' }))
    fireEvent.click(await screen.findByTestId('production-add-field'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.fieldNodes).toHaveLength(1),
    )
    const field = session.getProductionRoll(roll.id)!.fieldNodes![0]!
    const fieldNode = await screen.findByTestId(`rf-node-field:${field.id}`)
    expect(await within(fieldNode).findByTestId(`field-name-trigger-${field.id}`)).toHaveTextContent(
      '分组',
    )

    fireEvent.click(within(fieldNode).getByTestId(`field-color-${field.id}-cyan`))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.fieldNodes?.[0]?.color).toBe('cyan'),
    )

    fireEvent.click(within(fieldNode).getByTestId(`field-rename-${field.id}`))
    const nameInput = await screen.findByTestId(`field-name-input-${field.id}`)
    fireEvent.change(nameInput, { target: { value: '灯光区' } })
    fireEvent.blur(nameInput)
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.fieldNodes?.[0]?.name).toBe('灯光区'),
    )

    fireEvent.click(await within(fieldNode).findByTestId('rf-node-resizer'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.fieldNodes?.[0]).toMatchObject({ width: 720, height: 460 })
      expect(latest.nodePositions?.[`field:${field.id}`]).toEqual({ x: 40, y: 60 })
    })
  })

  test('右键空白处与快捷键可创建标签和分组', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, { sceneId: 'scene_001' as SceneId })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-pane-context'))
    const menu = await screen.findByTestId('production-context-menu')
    expect(within(menu).getByTestId('production-context-add-label')).toHaveTextContent('添加标签')
    expect(within(menu).getByTestId('production-context-add-field')).toHaveTextContent('添加分组')
    fireEvent.click(within(menu).getByTestId('production-context-add-label'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.labelNodes).toHaveLength(1)
      expect(latest.nodePositions?.[`label:${latest.labelNodes![0]!.id}`]).toEqual({
        x: 100,
        y: 50,
      })
    })

    fireEvent.click(screen.getByTestId('rf-pane-context'))
    fireEvent.click(await screen.findByTestId('production-context-add-field'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.fieldNodes).toHaveLength(1)
      expect(latest.nodePositions?.[`field:${latest.fieldNodes![0]!.id}`]).toEqual({
        x: 100,
        y: 50,
      })
    })

    fireEvent.keyDown(window, { key: 'A', code: 'KeyA', shiftKey: true })
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.labelNodes).toHaveLength(2),
    )
    fireEvent.keyDown(window, { key: '9', code: 'Digit9', shiftKey: true })
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.fieldNodes).toHaveLength(2),
    )
  })

  test('拖动分组会带动子节点，拖入和拖出会更新归属', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode()],
      fieldNodes: [fieldNode('pfield_group', { nodeIds: ['image:pimage_a'] })],
      nodePositions: {
        'field:pfield_group': { x: 100, y: 100 },
        'image:pimage_a': { x: 250, y: 180 },
      },
    })
    renderView(session, entityStore)

    const child = await screen.findByTestId('rf-node-image:pimage_a')
    expect(Number(child.getAttribute('data-x'))).toBe(150)
    expect(Number(child.getAttribute('data-y'))).toBe(80)

    act(() => xyflowMocks.dragNode!('field:pfield_group', { x: 200, y: 150 }))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.nodePositions?.['field:pfield_group']).toEqual({ x: 200, y: 150 })
      expect(latest.nodePositions?.['image:pimage_a']).toEqual({ x: 350, y: 230 })
    })

    act(() => xyflowMocks.dragNode!('image:pimage_a', { x: 300, y: 180 }))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.nodePositions?.['image:pimage_a']).toEqual({ x: 500, y: 330 })
      expect(latest.fieldNodes?.[0]?.nodeIds).toEqual(['image:pimage_a'])
    })

    act(() => xyflowMocks.dragNode!('image:pimage_a', { x: 900, y: 0 }))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.nodePositions?.['image:pimage_a']).toEqual({ x: 1100, y: 150 })
      expect(latest.fieldNodes?.[0]?.nodeIds).toBeUndefined()
    })
    await waitFor(() => {
      const detached = screen.getByTestId('rf-node-image:pimage_a')
      expect(Number(detached.getAttribute('data-x'))).toBe(1100)
      expect(Number(detached.getAttribute('data-y'))).toBe(150)
    })

    act(() => xyflowMocks.dragNode!('image:pimage_a', { x: 400, y: 250 }))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.nodePositions?.['image:pimage_a']).toEqual({ x: 400, y: 250 })
      expect(latest.fieldNodes?.[0]?.nodeIds).toEqual(['image:pimage_a'])
    })
  })

  test('调整分组尺寸并移除分组时保留子节点', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode()],
      fieldNodes: [fieldNode('pfield_group', { nodeIds: ['image:pimage_a'] })],
      nodePositions: {
        'field:pfield_group': { x: 100, y: 100 },
        'image:pimage_a': { x: 250, y: 180 },
      },
    })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-select-field:pfield_group'))
    const fieldElement = await screen.findByTestId('rf-node-field:pfield_group')
    fireEvent.click(await within(fieldElement).findByTestId('rf-node-resizer'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.fieldNodes?.[0]).toMatchObject({ width: 720, height: 460 })
      expect(latest.nodePositions?.['field:pfield_group']).toEqual({ x: 40, y: 60 })
      expect(latest.nodePositions?.['image:pimage_a']).toEqual({ x: 250, y: 180 })
    })

    fireEvent.click(within(fieldElement).getByTestId('field-remove-pfield_group'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.fieldNodes).toHaveLength(0)
      expect(latest.imageNodes).toHaveLength(1)
      expect(latest.nodePositions?.['image:pimage_a']).toEqual({ x: 250, y: 180 })
    })
    await waitFor(() => {
      const detached = screen.getByTestId('rf-node-image:pimage_a')
      expect(Number(detached.getAttribute('data-x'))).toBe(250)
      expect(Number(detached.getAttribute('data-y'))).toBe(180)
    })
  })

  test('删除分组时只移除分组本身，子节点保持为独立节点', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_a'), imageNode('pimage_b')],
      fieldNodes: [fieldNode('pfield_group', {
        nodeIds: ['image:pimage_a', 'image:pimage_b'],
      })],
      nodePositions: {
        'field:pfield_group': { x: 100, y: 100 },
        'image:pimage_a': { x: 160, y: 160 },
        'image:pimage_b': { x: 520, y: 160 },
      },
    })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-delete-group-with-children'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.fieldNodes).toHaveLength(0)
      expect(latest.imageNodes).toHaveLength(2)
    })
    expect(await screen.findByTestId('rf-node-image:pimage_a')).toBeInTheDocument()
    expect(screen.getByTestId('rf-node-image:pimage_b')).toBeInTheDocument()
  })

  test('删除分组与已选子节点时保留未选子节点', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode('pimage_a'), imageNode('pimage_b')],
      fieldNodes: [fieldNode('pfield_group', {
        nodeIds: ['image:pimage_a', 'image:pimage_b'],
      })],
      nodePositions: {
        'field:pfield_group': { x: 100, y: 100 },
        'image:pimage_a': { x: 160, y: 160 },
        'image:pimage_b': { x: 520, y: 160 },
      },
    })
    renderView(session, entityStore)

    fireEvent.click(await screen.findByTestId('rf-select-field:pfield_group'))
    fireEvent.click(screen.getByTestId('rf-select-image:pimage_a'))
    fireEvent.click(screen.getByTestId('rf-delete-group-with-children'))
    await waitFor(() => {
      const latest = session.getProductionRoll(roll.id)!
      expect(latest.fieldNodes).toHaveLength(0)
      expect(latest.imageNodes?.map((node) => node.id)).toEqual(['pimage_b'])
    })
    expect(screen.queryByTestId('rf-node-image:pimage_a')).not.toBeInTheDocument()
    expect(screen.getByTestId('rf-node-image:pimage_b')).toBeInTheDocument()
  })

  test('复制粘贴和创建副本会携带分组内的节点并重映射归属', async () => {
    const { session, entityStore } = makeWorld()
    const roll = addRoll(session, {
      sceneId: 'scene_001' as SceneId,
      imageNodes: [imageNode()],
      labelNodes: [labelNode('plabel_1', { text: '区域说明' })],
      fieldNodes: [fieldNode('pfield_group', {
        color: 'purple',
        nodeIds: ['image:pimage_a', 'label:plabel_1'],
      })],
      nodePositions: {
        'field:pfield_group': { x: 100, y: 100 },
        'image:pimage_a': { x: 250, y: 180 },
        'label:plabel_1': { x: 300, y: 220 },
      },
    })
    renderView(session, entityStore)

    const fieldNodeEl = await screen.findByTestId('rf-node-field:pfield_group')
    fireEvent.click(within(fieldNodeEl).getByTestId('rf-context-node-field:pfield_group'))
    const menu = await screen.findByTestId('production-context-menu')
    expect(within(menu).getByTestId('production-context-delete-node')).toHaveTextContent('移除分组')
    fireEvent.click(within(menu).getByTestId('production-context-copy'))
    fireEvent.click(screen.getByTestId('rf-pane-context'))
    fireEvent.click(await screen.findByTestId('production-context-paste'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.fieldNodes).toHaveLength(2),
    )

    let latest = session.getProductionRoll(roll.id)!
    const pastedField = latest.fieldNodes!.find((field) => field.id !== 'pfield_group')!
    const pastedImage = latest.imageNodes!.find((node) => node.id !== 'pimage_a')!
    const pastedLabel = latest.labelNodes!.find((node) => node.id !== 'plabel_1')!
    expect(pastedField).toMatchObject({
      color: 'purple',
      nodeIds: [`image:${pastedImage.id}`, `label:${pastedLabel.id}`],
    })
    expect(latest.nodePositions?.[`field:${pastedField.id}`]).toEqual({ x: 100, y: 50 })
    expect(latest.nodePositions?.[`image:${pastedImage.id}`]).toEqual({ x: 250, y: 130 })
    expect(latest.nodePositions?.[`label:${pastedLabel.id}`]).toEqual({ x: 300, y: 170 })

    const pastedFieldEl = await screen.findByTestId(`rf-node-field:${pastedField.id}`)
    fireEvent.click(within(pastedFieldEl).getByTestId(`rf-context-node-field:${pastedField.id}`))
    fireEvent.click(await screen.findByTestId('production-context-duplicate'))
    await waitFor(() =>
      expect(session.getProductionRoll(roll.id)?.fieldNodes).toHaveLength(3),
    )
    latest = session.getProductionRoll(roll.id)!
    const duplicatedField = latest.fieldNodes!.find(
      (field) => field.id !== 'pfield_group' && field.id !== pastedField.id,
    )!
    expect(latest.nodePositions?.[`field:${duplicatedField.id}`]).toEqual({ x: 132, y: 82 })
    expect(duplicatedField.nodeIds).toHaveLength(2)
    expect(duplicatedField.nodeIds?.every((id) =>
      id !== `image:${pastedImage.id}` && id !== `label:${pastedLabel.id}`,
    )).toBe(true)
  })
})
