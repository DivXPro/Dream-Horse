import { useContext } from 'react'
import { Handle, Position, useNodeId } from '@xyflow/react'
import { Image as ImageIcon, Package, Park, Plus, SpeakerHigh, TextT, Users, VideoCamera } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import type { FlowInputKind } from './flow-model.js'
import { ProductionFlowContext, useFlowCardInteraction } from './flow-context.js'

function MagneticHandleVisual({
  side,
  connected = false,
  revealed = false,
}: {
  side: 'left' | 'right'
  connected?: boolean
  revealed?: boolean
}) {
  return (
    <span
      data-testid={`handle-visual-${side}`}
      className={cn(
        'pointer-events-none absolute inset-0 flex items-center justify-center transition-[opacity,translate,scale] duration-200 ease-out',
        side === 'left'
          ? 'translate-x-1 group-hover/flow:translate-x-0 group-data-[flow-near=true]/flow:translate-x-0'
          : '-translate-x-1 group-hover/flow:translate-x-0 group-data-[flow-near=true]/flow:translate-x-0',
        revealed
          ? 'translate-x-0! scale-100 opacity-100'
          : 'scale-50 opacity-0 group-hover/flow:scale-100 group-hover/flow:opacity-100 group-data-[flow-near=true]/flow:scale-100 group-data-[flow-near=true]/flow:opacity-100',
      )}
    >
      {side === 'left' ? (
        <span
          className="pointer-events-none flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-foreground/70 bg-background/55 shadow-[0_1px_3px_rgba(0,0,0,0.16)] backdrop-blur-sm group-hover/flow:pointer-events-auto"
        >
          {connected && (
            <span
              data-testid="handle-connection-dot-left"
              className="size-1.5 shrink-0 rounded-full bg-foreground/80 shadow-[0_0_0_1px_rgba(255,255,255,0.08)]"
            />
          )}
        </span>
      ) : (
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background/92 text-muted-foreground shadow-[0_2px_8px_-2px_rgba(0,0,0,0.28)] backdrop-blur-sm transition-[transform,color,background-color] duration-100 ease-out group-hover/flow:text-foreground"
        >
          <Plus className="size-3.5" weight="bold" />
        </span>
      )}
    </span>
  )
}

export const nodeInputPortRail =
  'absolute top-1/2 right-full z-30 flex translate-x-[calc(1rem+11px)] -translate-y-1/2 flex-col items-end pr-4 transition-transform duration-200 ease-out group-data-[flow-expanded=true]/flow:translate-x-0'

export type ReferenceInputKind = FlowInputKind | 'video' | 'audio'

export const referenceInputTypes = {
  text: { labelKey: 'production.nodes.textInput', Icon: TextT },
  image: { labelKey: 'production.nodes.imageInput', Icon: ImageIcon },
  character: { labelKey: 'production.nodes.characterInput', Icon: Users },
  set: { labelKey: 'production.nodes.setInput', Icon: Park },
  prop: { labelKey: 'production.nodes.propInput', Icon: Package },
  video: { labelKey: 'production.nodes.videoInput', Icon: VideoCamera },
  audio: { labelKey: 'production.nodes.audioInput', Icon: SpeakerHigh },
} as const satisfies Record<ReferenceInputKind, { labelKey: string; Icon: typeof ImageIcon }>

const productionInputKinds: readonly FlowInputKind[] = ['text', 'image', 'character', 'set', 'prop']

export function FlowSourceHandle({ className }: { className?: string }) {
  const { nearNodeId, connecting } = useFlowCardInteraction()
  const nodeId = useNodeId()
  const revealed = connecting || (nodeId !== null && nearNodeId === nodeId)
  return (
    <Handle
      type="source"
      position={Position.Right}
      data-magnetic-anchor="right"
      style={{
        translate:
          'calc(var(--flow-port-base-x, 0px) + var(--handle-pull-x, 0px)) var(--handle-pull-y, 0px)',
      }}
      className={cn(
        'right-[-27px]! h-6! min-w-0! border-0! bg-transparent! transition-[width,translate] duration-200 ease-out',
        revealed
          ? 'w-6! [--flow-port-base-x:0px]'
          : 'w-0.5! [--flow-port-base-x:-28px]',
        className,
      )}
    >
      <MagneticHandleVisual side="right" revealed={revealed} />
    </Handle>
  )
}

export function NodeInputPort({
  testIdPrefix,
  nodeId,
  kind,
  handleId = kind,
  label,
  Icon,
  current,
  total,
  connected,
  revealed,
  rowIndex = 0,
  rowCount = 1,
  gapPx = 12,
}: {
  testIdPrefix: 'image' | 'text' | 'shoot' | 'shot' | 'video'
  nodeId: string
  kind: ReferenceInputKind | 'roll'
  handleId?: string
  label: string
  Icon: typeof ImageIcon
  current: number
  total: number
  connected: boolean
  revealed: boolean
  rowIndex?: number
  rowCount?: number
  gapPx?: number
}) {
  const collapsedY = ((rowCount - 1) / 2 - rowIndex) * (22 + gapPx)
  return (
    <div
      data-testid={`${testIdPrefix}-input-${kind}-${nodeId}`}
      data-magnetic-port="left"
      style={{ '--port-collapse-y': `${collapsedY}px` } as React.CSSProperties}
      className="group/port relative flex h-[22px] items-center justify-end gap-2 transition-transform duration-200 ease-out [transform:translateY(0px)] group-data-[flow-expanded=false]/flow:[transform:translateY(var(--port-collapse-y,0px))]"
    >
      <span
        data-testid={`${testIdPrefix}-input-label-${kind}-${nodeId}`}
        className={cn(
          'pointer-events-none flex items-center gap-1.5 whitespace-nowrap text-[11px] leading-4 font-medium text-muted-foreground/90 transition-[opacity,translate] duration-200 ease-out',
          revealed
            ? 'translate-x-0 opacity-100'
            : 'translate-x-1 opacity-0 group-hover/flow:translate-x-0 group-hover/flow:opacity-100 group-focus-within/flow:translate-x-0 group-focus-within/flow:opacity-100 group-data-[flow-near=true]/flow:translate-x-0 group-data-[flow-near=true]/flow:opacity-100',
        )}
        style={{
          transform: 'translate(var(--handle-pull-x, 0px), var(--handle-pull-y, 0px))',
        }}
      >
        <Icon className="size-3.5 shrink-0 opacity-75" />
        <span>{label}</span>
        <span className="text-[10px] font-normal tabular-nums text-muted-foreground/55">
          {current}/{total}
        </span>
      </span>
      <span className="relative block size-[22px] shrink-0">
        <Handle
          id={handleId}
          type="target"
          position={Position.Left}
          aria-label={label}
          data-magnetic-anchor="left"
          style={{
            translate: 'var(--handle-pull-x, 0px) var(--handle-pull-y, 0px)',
          }}
          className="absolute! top-0! left-1/2! -ml-px! h-[22px]! w-0.5! min-w-0! transform-none! border-0! bg-transparent! transition-transform duration-200 ease-out"
        >
          <MagneticHandleVisual side="left" connected={connected} revealed={revealed} />
        </Handle>
      </span>
    </div>
  )
}

export function ReferenceInputPorts({
  nodeType,
  nodeId,
  sourceIds,
  textCount,
  imageCount,
  videoCount = 0,
  audioCount = 0,
  kinds,
}: {
  nodeType: 'image' | 'text' | 'video'
  nodeId: string
  sourceIds: readonly string[]
  textCount: number
  imageCount: number
  videoCount?: number
  audioCount?: number
  kinds?: readonly ReferenceInputKind[] | undefined
}) {
  const { t } = useTranslation()
  const { nearNodeId, connecting } = useFlowCardInteraction()
  const flow = useContext(ProductionFlowContext)
  const flowNodeId = useNodeId()
  const ports = kinds ?? productionInputKinds
  const totals = {
    text: textCount,
    image: imageCount,
    video: videoCount,
    audio: audioCount,
    character: flow?.references.characters.length ?? 0,
    set: flow?.references.sets.length ?? 0,
    prop: flow?.references.props.length ?? 0,
  }
  return (
    <div className={cn(nodeInputPortRail, nodeType === 'image' ? 'gap-3' : 'gap-2.5')}>
      {ports.map((kind, index) => {
        const { labelKey, Icon } = referenceInputTypes[kind]
        const current = sourceIds.filter((sourceId) => sourceId.startsWith(`${kind}:`)).length
        return (
          <NodeInputPort
            key={kind}
            testIdPrefix={nodeType}
            nodeId={nodeId}
            kind={kind}
            label={t(labelKey)}
            Icon={Icon}
            current={current}
            total={totals[kind]}
            connected={current > 0}
            revealed={connecting || nearNodeId === flowNodeId}
            rowIndex={index}
            rowCount={ports.length}
            gapPx={nodeType === 'image' ? 12 : 10}
          />
        )
      })}
    </div>
  )
}
