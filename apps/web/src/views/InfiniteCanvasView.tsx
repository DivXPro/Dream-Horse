import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, ReactFlow, ReactFlowProvider, SelectionMode,
  useEdgesState, useNodesState, useReactFlow, useViewport, type Edge, type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArrowArcLeft, ArrowArcRight, FolderOpen, Infinity as InfinityIcon, Trash } from '@phosphor-icons/react'
import { createId, type CanvasCard, type StageSceneSummary } from '@dreamloom/script-core'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { importMediaMember } from '@/media-library/api'
import { CardNode, cardIcons, cardKinds, type FlowCard } from '../canvas/CardNode.js'
import { useCanvasModels } from '../canvas/GenerationControls.js'
import { CanvasWrites, useCanvasWrites } from '../canvas/writes.js'
import {
  canConnect, cardSize, editorImage, mediaKind, outputKind, patchCard, placeCard, removeCards, uploadTypes,
  type CardKind,
} from '../canvas/cards.js'
import { appConfig } from '../config.js'
import { CanvasContextMenu, type CanvasMenuEntry } from '../production/CanvasContextMenu.js'
import { CanvasZoomControl } from '../production/CanvasZoomControl.js'
import type { CanvasPoint } from '../production/card-placement.js'
import { CanvasImageEditor } from '../production/ProductionImageEditor.js'
import { ProductionMediaPicker } from '../production/ProductionMediaPicker.js'
import { useAppRuntime } from '../runtime.js'
import { createStageScene } from '../stage/api.js'
import { SceneNameDialog } from '../stage/SceneNameDialog.js'
import { StageScenePicker, useStageSceneOptions } from '../stage/StageScenePicker.js'

const nodeTypes = { card: CardNode }
const panelClass = 'flex items-center gap-1 rounded-full border border-border/60 bg-background/90 p-1 shadow-lg backdrop-blur-xl'
type Menu = { anchor: CanvasPoint; node?: string; edge?: Edge }

function readViewport(key: string): Viewport | undefined {
  try {
    const view = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (view && Number.isFinite(view.x) && Number.isFinite(view.y) && view.zoom >= 0.1 && view.zoom <= 3) return view
  } catch {
    return undefined
  }
}

function ZoomControls() {
  const { zoom } = useViewport()
  const flow = useReactFlow()
  return (
    <CanvasZoomControl zoom={zoom} minZoom={0.1} maxZoom={3} testIdPrefix="infinite-canvas"
      className="absolute bottom-5 left-4 z-10 max-lg:bottom-20"
      onFit={() => void flow.fitView({ padding: 0.2, duration: 200, maxZoom: 1 })}
      onZoom={(next) => void flow.zoomTo(next, { duration: 150 })} />
  )
}

function CanvasWorkspace() {
  const { t } = useTranslation()
  const { dramaId, session, assetStore } = useAppRuntime()
  const { resolvedTheme } = useTheme()
  const flow = useReactFlow<FlowCard>()
  const container = useRef<HTMLElement>(null)
  const libraryButton = useRef<HTMLButtonElement>(null)
  const [cards, setCards] = useState(() => session.getCanvasCards())
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowCard>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [menu, setMenu] = useState<Menu | null>(null)
  const [picker, setPicker] = useState<'stage' | 'newStage' | 'library' | null>(null)
  const [editorId, setEditorId] = useState<string>()
  const editor = editorId && cards[editorId]
  const { track, saveEditor } = useCanvasWrites(!!editor)
  const insertAt = useRef<CanvasPoint | undefined>(undefined)
  const models = useCanvasModels()
  const stageOptions = useStageSceneOptions(picker === 'stage')
  const viewportKey = `dreamloom:canvas:${dramaId}:viewport`
  const initialViewport = useMemo(() => readViewport(viewportKey), [viewportKey])

  useLayoutEffect(() => session.subscribe(() => setCards(session.getCanvasCards())), [session])

  const add = useCallback((kind: CardKind, point: CanvasPoint | undefined, fields: Partial<CanvasCard>) => {
    const rect = container.current?.getBoundingClientRect()
    if (!rect) return
    const zoom = flow.getZoom()
    const size = cardSize(kind)
    const viewport = {
      ...flow.screenToFlowPosition({ x: rect.left + 32, y: rect.top + 60 }),
      width: (rect.width - 64) / zoom, height: (rect.height - 150) / zoom,
    }
    const center = point ?? flow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    const preferred = { x: center.x - size.width / 2, y: center.y - size.height / 2 }
    const position = placeCard(session.getCanvasCards(), kind, preferred, viewport)
    const id = createId('card')
    session.addCanvasCard({ id, kind, position, inputs: [], ...fields })
    if (position.x < viewport.x || position.y < viewport.y ||
      position.x + size.width > viewport.x + viewport.width || position.y + size.height > viewport.y + viewport.height) {
      void flow.setCenter(position.x + size.width / 2, position.y + size.height / 2, { zoom, duration: 180 })
    }
    return id
  }, [session, flow])

  const edit = useCallback((card: CanvasCard) => {
    if (card.kind === 'imageEdit') setEditorId(card.id)
    else setEditorId(add('imageEdit', { x: card.position.x + 560, y: card.position.y + 128 }, { inputs: [card.id] }))
  }, [add])

  useLayoutEffect(() => {
    setNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]))
      return Object.values(cards).map((card) => {
        const old = previous.get(card.id)
        return {
          ...old, id: card.id, type: 'card', position: old?.dragging ? old.position : card.position,
          data: { card, cards, models, edit },
        }
      })
    })
    setEdges((current) => {
      const previous = new Map(current.map((edge) => [edge.id, edge]))
      return Object.values(cards).flatMap((card) => card.inputs.filter((id) => cards[id]).map((source) => {
        const id = `${source}:${card.id}`
        return previous.get(id) ?? { id, source, target: card.id, style: { strokeWidth: 2 } }
      }))
    })
  }, [cards, models, edit, setNodes, setEdges])

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (picker || editor || menu || event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, [contenteditable], [role=dialog], [role=listbox]')) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) session.redo()
        else session.undo()
      }
      if (event.shiftKey && event.code === 'Digit1') void flow.fitView({ padding: 0.2, maxZoom: 1 })
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [session, flow, picker, editor, menu])

  function choose(kind: CardKind, point?: CanvasPoint) {
    if (kind !== 'stage') return add(kind, point, {})
    insertAt.current = point
    setPicker('stage')
  }

  function selectStage(scene: Pick<StageSceneSummary, 'id' | 'name'>) {
    const existing = Object.values(cards).find((card) => card.stageId === scene.id)
    if (existing) void flow.fitView({ nodes: [{ id: existing.id }], maxZoom: 1, duration: 200 })
    else add('stage', insertAt.current, { name: scene.name, stageId: scene.id })
    setPicker(null)
  }

  async function drop(files: File[], point: CanvasPoint) {
    for (const file of files) {
      try {
        const kind = mediaKind(file)
        const { assetId } = await assetStore.upload(file, uploadTypes[kind])
        add(kind, point, { assetId, name: file.name })
      } catch (error) {
        toast.error(errorText(error, t))
      }
    }
  }

  const entries: CanvasMenuEntry[] = menu?.node || menu?.edge ? [{
    type: 'item', key: 'delete', label: t(menu.node ? 'production.canvas.deleteCard' : 'production.canvas.deleteEdge'),
    destructive: true, icon: <Trash />, onSelect: () => removeCards(session, menu.node ? [menu.node] : [], menu.edge ? [menu.edge] : []),
  }] : cardKinds.map((kind) => {
    const Icon = cardIcons[kind]
    return { type: 'item', key: kind, label: t(`canvas.${kind}`), icon: <Icon />,
      onSelect: () => choose(kind, menu ? flow.screenToFlowPosition(menu.anchor) : undefined) }
  })

  return (
    <main ref={container} data-testid="infinite-canvas" aria-label={t('canvas.title')}
      className="production-flow relative isolate min-h-0 flex-1 overflow-hidden bg-background"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        void track(drop([...event.dataTransfer.files], flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })))
      }}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.classList.contains('react-flow__pane')) {
          setMenu({ anchor: { x: event.clientX, y: event.clientY } })
        }
      }}>
      <CanvasWrites.Provider value={track}>
        <ReactFlow<FlowCard>
          nodeTypes={nodeTypes} nodes={nodes} edges={edges}
          onEdgesChange={onEdgesChange}
          onNodesChange={(changes) => {
            onNodesChange(changes)
            const moved = changes.flatMap((change) => change.type === 'position' && change.position && !change.dragging
              ? [{ id: change.id, position: change.position }] : [])
            if (moved.length) session.updateCanvasCards(moved, [], 'local')
          }}
          onDelete={({ nodes, edges }) => removeCards(session, nodes.map((node) => node.id), edges)}
          isValidConnection={({ source, target }) => canConnect(cards, source, target)}
          onConnect={({ source, target }) => {
            const latest = session.getCanvasCards()
            const card = latest[target]
            if (card && canConnect(latest, source, target)) patchCard(session, target, { inputs: [...card.inputs, source] })
          }}
          onPaneContextMenu={(event) => {
            event.preventDefault()
            setMenu({ anchor: { x: event.clientX, y: event.clientY } })
          }}
          onNodeContextMenu={(event, node) => {
            event.preventDefault()
            setMenu({ anchor: { x: event.clientX, y: event.clientY }, node: node.id })
          }}
          onEdgeContextMenu={(event, edge) => {
            event.preventDefault()
            setMenu({ anchor: { x: event.clientX, y: event.clientY }, edge })
          }}
          selectionOnDrag selectionMode={SelectionMode.Partial} panOnDrag={[1]} panOnScroll
          panActivationKeyCode="Space" zoomOnPinch zoomOnScroll zoomOnDoubleClick={false}
          deleteKeyCode={editor || picker ? null : ['Backspace', 'Delete']}
          minZoom={0.1} maxZoom={3} proOptions={{ hideAttribution: true }}
          colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
          {...(initialViewport && { defaultViewport: initialViewport })}
          onMoveEnd={(_, view) => {
            try { localStorage.setItem(viewportKey, JSON.stringify(view)) } catch { return }
          }}>
          <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="var(--canvas-grid-dot)" bgColor="transparent" />
        </ReactFlow>
      </CanvasWrites.Provider>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-14 items-center gap-2 px-5" data-window-drag-header>
        <h1 className="text-sm font-medium">{t('canvas.title')}</h1>
        <div className="pointer-events-auto flex items-center gap-1">
          <IconTooltipButton side="bottom" disabled={!session.canUndo()} label={t('production.editor.undo')} onClick={() => session.undo()}><ArrowArcLeft /></IconTooltipButton>
          <IconTooltipButton side="bottom" disabled={!session.canRedo()} label={t('production.editor.redo')} onClick={() => session.redo()}><ArrowArcRight /></IconTooltipButton>
        </div>
      </header>
      {!nodes.length && (
        <div className="pointer-events-none absolute inset-0 grid place-content-center justify-items-center gap-2 px-6 text-center text-muted-foreground">
          <InfinityIcon className="mb-2 size-12" weight="thin" />
          <p className="text-sm text-foreground">{t('canvas.empty')}</p>
          <p className="text-xs">{t('canvas.connect')}</p>
        </div>
      )}
      <ZoomControls />
      <div role="toolbar" aria-label={t('production.toolbar.addNodes')}
        className={`${panelClass} absolute bottom-4 left-1/2 z-10 max-w-[96%] -translate-x-1/2 overflow-x-auto`}>
        {cardKinds.map((kind) => {
          const Icon = cardIcons[kind]
          return (
            <IconTooltipButton key={kind} size="icon" label={t(`canvas.${kind}`)} className="rounded-full"
              data-testid={`canvas-add-${kind}`} onClick={() => choose(kind)}>
              <Icon className="size-5" />
            </IconTooltipButton>
          )
        })}
        <span className="mx-1 h-5 w-px shrink-0 bg-border" />
        <IconTooltipButton ref={libraryButton} size="icon" label={t('production.media.importLibrary')}
          className="rounded-full" onClick={() => setPicker('library')}><FolderOpen className="size-5" /></IconTooltipButton>
      </div>
      <CanvasContextMenu testIdPrefix="canvas" open={!!menu} anchor={menu?.anchor ?? null}
        label={t('canvas.title')} entries={entries} onOpenChange={(open) => { if (!open) setMenu(null) }} />
      {picker === 'library' && <ProductionMediaPicker trigger={libraryButton} onClose={() => setPicker(null)}
        onImport={(entryId, source, name) => track(importMediaMember(dramaId, entryId, source).then(({ kind, assetId }) => {
          add(kind, undefined, { name, assetId })
        }))} />}
      {picker === 'stage' && <StageScenePicker title={t('canvas.stage')} description={t('canvas.stagePicker')}
        options={stageOptions} onSelect={selectStage} onClose={() => setPicker(null)} onCreate={() => setPicker('newStage')}
        statusFor={(id) => Object.values(cards).some((card) => card.stageId === id) ? t('production.media.locateStage') : undefined} />}
      {picker === 'newStage' && <SceneNameDialog title={t('stage.views.drama.newScene')} description={t('canvas.stage')}
        submitLabel={t('stage.views.drama.createSubmit')} onClose={() => setPicker(null)}
        onSubmit={(name) => track(createStageScene({ dramaId, baseUrl: appConfig.apiBase.replace(/\/api\/?$/, '') }, name).then(selectStage))} />}
      {editor && <CanvasImageEditor saveRef={saveEditor} source={editorImage(editor, cards)} assetStore={assetStore}
        images={Object.values(cards).filter((card) => outputKind(card.kind) === 'image').map((card) => editorImage(card, cards))}
        onSave={(assetId, document) => patchCard(session, editor.id, { assetId, editor: document })}
        onClose={() => setEditorId(undefined)} />}
    </main>
  )
}

export default function InfiniteCanvasView() {
  return <ReactFlowProvider><CanvasWorkspace /></ReactFlowProvider>
}
