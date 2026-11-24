import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { TFunction } from 'i18next'
import { Handle, NodeToolbar, Position, useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import { ArrowCounterClockwise, ArrowUp, At as AtSign, CaretDown, CaretLeft as ChevronLeft, Check, CaretRight as ChevronRight, FilmSlate as Clapperboard, Clock, Image as ImageIcon, Images, CircleNotch as Loader2, ChatText as MessageSquare, Package, PaintBrush, PaintBrushHousehold, Palette, Paperclip, Park, Play as PlayIcon, Plus, ArrowsOut as Expand, Sparkle as Sparkles, Stack, TextT, Trash as Trash2, UploadSimple as Upload, Users, VideoCamera, WarningCircle, X } from '@phosphor-icons/react'
import { createId, resolveInlineMentionText, ROLL_MAX_SEC } from '@dreamloom/script-core'
import type {
  CharacterId,
  InlineMention,
  SetId,
  ProductionImageNode,
  ProductionImageNodeId,
  ProductionRoll,
  ProductionShot,
  ProductionTextNode,
  ProductionTextNodeId,
  PropId,
  Shot,
} from '@dreamloom/script-core'
import { toast } from 'sonner'
import { characterLookAssetId } from '../entities/character-look.js'
import { cn } from '@/lib/utils'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import { runWithConcurrency } from '@/lib/concurrency'
import { useTranslation } from '@/i18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ImageArea } from '../components/ImageArea.js'
import {
  ProductionEntityCard,
  productionEntityMeta,
  type ProductionEntityRef,
} from './ProductionEntityCard.js'
import { GenErrorAlert } from '../components/GenErrorAlert.js'
import { ShotDescriptionEditor } from '../components/ShotDescriptionEditor.js'
import { collectProductionShotReferences, collectRollReferences, collectSetReferences } from '../imagegen/references.js'
import {
  imageSizeForAspectRatio,
  rollReferenceMode,
  rollShootSettings,
  rollUsesStoryboardReference,
} from './reference-config.js'
import {
  patchProductionImageNode,
  productionImageDefaultName,
  productionImageReferences,
  productionImageVersions,
} from './image-nodes.js'
import { patchProductionTextNode, setProductionTextReferenceNode } from './text-nodes.js'
import { ImageInpaintCanvas, type ImageInpaintCanvasHandle } from './ImageInpaintCanvas.js'
import { noteKind } from './planner-note.js'
import { productionShootPromptText } from './shoot-references.js'
import {
  ShootAspectRatioControl,
  ShootModeControl,
  ShootResolutionControl,
  ShootStyleGrid,
  resolveShootProviderSettings,
} from './ShootSettingsControls.js'
import {
  SEGMENT_MIN_SEC,
  firstFrameShot,
  missingShootPrerequisites,
  rollBudgetSec,
  rollDisplayName,
  rollTotalSec,
  shotReferenceHandleId,
  type FlowInputKind,
  videoDurationSec,
  videoTimeline,
} from './flow-model.js'
import { RollTimeline, segmentColor } from './roll-timeline.js'
import { useProductionFlow, type ProductionFlowContextValue } from './flow-context.js'
import { assembleSceneRollBrief } from '../videogen/brief.js'
import type { VideoPreflightBody } from '../videogen/api.js'
import type { SceneVideoVersion } from '../videogen/useVideoGenJobs.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import type { AgentNodeReference } from '../agent/prompt-request.js'

/** 行内失败 Alert + 重试(与卡片/分镜卡统一的错误提示)。 */
function InlineGenError({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return <GenErrorAlert title={title} message={message} {...(onRetry ? { onRetry } : {})} />
}

/** 每条开拍前置项的颜色语义:布景、角色、分镜、图片、时长、预算。 */
const MISSING_PREREQ_DOT_CLASS: Record<string, string> = {
  'production.prereq.setBound': 'bg-sky-400',
  'production.prereq.characterAvatars': 'bg-violet-400',
  'production.prereq.needShot': 'bg-cyan-400',
  'production.prereq.needShotImage': 'bg-amber-400',
  'production.prereq.segmentTooShort': 'bg-orange-400',
  'production.prereq.overBudget': 'bg-rose-500',
}

const IMAGE_CARD_WIDTH_REM = 20

function FlowNodeFrame({
  testId,
  className,
  style,
  children,
  selected = false,
  agentReference,
  onRemove,
  title,
  titleIcon,
  titleMeta,
  titleAccessory,
  toolbarActions,
  toolbarPersistent = false,
  floatingBelow,
}: {
  testId: string
  className?: string
  style?: CSSProperties | undefined
  children: React.ReactNode
  selected?: boolean | undefined
  agentReference: AgentNodeReference
  onRemove?: () => void
  title: React.ReactNode
  titleIcon?: React.ReactNode
  titleMeta?: string | undefined
  titleAccessory?: React.ReactNode
  toolbarActions?: React.ReactNode
  toolbarPersistent?: boolean
  floatingBelow?: React.ReactNode
}) {
  const [hovered, setHovered] = useState(false)
  const [toolbarHovered, setToolbarHovered] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const toolbarHideTimer = useRef<{ id: number; pointerLeft: boolean } | null>(null)
  const { t } = useTranslation()
  const nodeId = useNodeId()
  const updateNodeInternals = useUpdateNodeInternals()
  const mountedRef = useRef(false)
  const boundsSyncFrame = useRef<number | null>(null)
  const expanded = hovered || toolbarHovered || selected || chatOpen
  const toolbarVisible = hovered || toolbarHovered || selected || chatOpen
  const { nearNodeId, connecting, inpaintNodeId } = useProductionFlow()
  const toolbarMounted = inpaintNodeId == null && (toolbarVisible || toolbarPersistent)
  const near = connecting || (nodeId !== null && nearNodeId === nodeId)
  const portsExpanded = hovered || toolbarHovered || chatOpen || near

  const cancelToolbarHide = useCallback(() => {
    if (toolbarHideTimer.current === null) return
    window.clearTimeout(toolbarHideTimer.current.id)
    toolbarHideTimer.current = null
  }, [])

  const hasOpenToolbarPopup = useCallback(() => {
    const toolbar = document.querySelector<HTMLElement>(`[data-testid="${testId}-toolbar"]`)
    return Boolean(toolbar?.querySelector('[aria-haspopup][aria-expanded="true"]'))
  }, [testId])

  const scheduleToolbarHide = useCallback((pointerLeft = false) => {
    const hideAfterPointerLeave = pointerLeft || toolbarHideTimer.current?.pointerLeft === true
    cancelToolbarHide()
    const hideIfIdle = () => {
      if (hasOpenToolbarPopup()) {
        scheduleCheck()
        return
      }
      toolbarHideTimer.current = null
      setHovered(false)
      setToolbarHovered(false)
    }
    const scheduleCheck = () => {
      toolbarHideTimer.current = {
        id: window.setTimeout(hideIfIdle, 120),
        pointerLeft: hideAfterPointerLeave,
      }
    }
    scheduleCheck()
  }, [cancelToolbarHide, hasOpenToolbarPopup])

  useEffect(
    () => () => {
      cancelToolbarHide()
    },
    [cancelToolbarHide],
  )

  useEffect(() => {
    if (nodeId === null) return
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    const startedAt = performance.now()
    let frame = 0
    const syncPortBounds = (now: number) => {
      updateNodeInternals(nodeId)
      if (now - startedAt < 240) frame = window.requestAnimationFrame(syncPortBounds)
    }
    frame = window.requestAnimationFrame(syncPortBounds)
    return () => window.cancelAnimationFrame(frame)
  }, [expanded, near, nodeId, updateNodeInternals])

  const syncHandleBounds = useCallback(() => {
    if (nodeId === null || boundsSyncFrame.current !== null) return
    boundsSyncFrame.current = window.requestAnimationFrame(() => {
      boundsSyncFrame.current = null
      updateNodeInternals(nodeId)
    })
  }, [nodeId, updateNodeInternals])

  useEffect(
    () => () => {
      if (boundsSyncFrame.current === null) return
      window.cancelAnimationFrame(boundsSyncFrame.current)
    },
    [],
  )

  const setHandlePull = (anchor: HTMLElement, x: string, y: string) => {
    const port = anchor.closest<HTMLElement>('[data-magnetic-port]') ?? anchor
    port.style.setProperty('--handle-pull-x', x)
    port.style.setProperty('--handle-pull-y', y)
    anchor.style.setProperty('--handle-pull-x', x)
    anchor.style.setProperty('--handle-pull-y', y)
  }

  const updateHandlePull = (event: React.PointerEvent<HTMLDivElement>) => {
    const root = rootRef.current
    if (!root) return
    const range = 72
    const maxPull = 3.5
    for (const anchor of root.querySelectorAll<HTMLElement>('[data-magnetic-anchor]')) {
      const rect = anchor.getBoundingClientRect()
      const dx = event.clientX - (rect.left + rect.width / 2)
      const dy = event.clientY - (rect.top + rect.height / 2)
      const distance = Math.hypot(dx, dy)
      if (distance < 0.01 || distance > range) {
        setHandlePull(anchor, '0px', '0px')
        continue
      }
      const strength = 1 - distance / range
      setHandlePull(
        anchor,
        `${((dx / distance) * strength * maxPull).toFixed(2)}px`,
        `${((dy / distance) * strength * maxPull).toFixed(2)}px`,
      )
    }
    syncHandleBounds()
  }

  const resetHandlePull = () => {
    const root = rootRef.current
    if (!root) return
    for (const anchor of root.querySelectorAll<HTMLElement>('[data-magnetic-anchor]')) {
      setHandlePull(anchor, '0px', '0px')
    }
    syncHandleBounds()
  }

  const syncHandleBoundsAfterTransition = (event: React.TransitionEvent<HTMLDivElement>) => {
    if (nodeId === null) return
    if (!(event.target instanceof HTMLElement)) return
    if (!event.target.matches('[data-magnetic-anchor]')) return
    if (event.propertyName !== 'translate' && event.propertyName !== 'transform') return
    updateNodeInternals(nodeId)
  }

  const sendToAgent = () => {
    const message = draft.trim()
    if (!message) return
    requestAgentPrompt({ text: message, references: [agentReference] })
    setDraft('')
    setChatOpen(false)
  }

  return (
    <div
      ref={rootRef}
      data-testid={testId}
      data-flow-expanded={portsExpanded}
      data-flow-near={near}
      className={cn('group/flow relative', className)}
      style={style}
      onMouseEnter={() => {
        cancelToolbarHide()
        setHovered(true)
      }}
      onMouseLeave={() => {
        resetHandlePull()
        scheduleToolbarHide(true)
      }}
      onPointerMove={updateHandlePull}
      onTransitionEnd={syncHandleBoundsAfterTransition}
    >
      {toolbarMounted && (
        <NodeToolbar
          isVisible={toolbarMounted}
          position={Position.Top}
          offset={8}
          align="center"
          role="toolbar"
          aria-label={t('production.nodes.nodeToolbar')}
          aria-hidden={!toolbarVisible}
          data-testid={`${testId}-toolbar`}
          className={cn(
            'nodrag group/toolbar flex h-9 w-fit items-center rounded-full border border-border/60 bg-background/40 p-1 text-sm text-popover-foreground shadow-[0_8px_24px_-12px_rgba(0,0,0,0.75)] backdrop-blur-2xl transition-[opacity,translate,background-color] duration-150 ease-out hover:bg-background/75 [&_button]:focus-visible:border-transparent [&_button]:focus-visible:ring-0',
            toolbarVisible
              ? 'pointer-events-auto translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-1 opacity-0',
          )}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseEnter={() => {
            cancelToolbarHide()
            setToolbarHovered(true)
          }}
          onMouseLeave={() => {
            scheduleToolbarHide(true)
          }}
          onFocusCapture={() => {
            if (toolbarHideTimer.current?.pointerLeft) return
            cancelToolbarHide()
            setToolbarHovered(true)
          }}
          onBlur={(event) => {
            const nextTarget = event.relatedTarget
            if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
            setChatOpen(false)
            scheduleToolbarHide()
          }}
        >
          <div
            data-testid={`${testId}-toolbar-content`}
            className={cn(
              'flex h-full items-center gap-1.5 transition-opacity duration-150 ease-out',
              hovered
                ? 'opacity-50 group-hover/toolbar:opacity-100 group-focus-within/toolbar:opacity-100'
                : 'opacity-100',
            )}
          >
            {toolbarActions}
            {toolbarActions !== undefined && (
              <span
                role="separator"
                aria-orientation="vertical"
                className="mx-0.5 h-5 w-px shrink-0 bg-border/80"
              />
            )}
            <Tooltip delay={150}>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('production.nodes.discuss')}
                    aria-expanded={chatOpen}
                    className="size-7 rounded-full [&_svg]:size-[18px]"
                    onClick={(event) => {
                      event.stopPropagation()
                      setChatOpen((open) => !open)
                    }}
                  >
                    <MessageSquare />
                  </Button>
                }
              />
              <TooltipContent>{t('production.nodes.discuss')}</TooltipContent>
            </Tooltip>
            {onRemove && (
              <>
                <span
                  role="separator"
                  aria-orientation="vertical"
                  className="mx-0.5 h-5 w-px shrink-0 bg-border/80"
                />
                <Tooltip delay={150}>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('production.nodes.removeFromRoll')}
                        className="size-7 rounded-full [&_svg]:size-[18px]"
                        onClick={(event) => {
                          event.stopPropagation()
                          onRemove()
                        }}
                      >
                        <Trash2 />
                      </Button>
                    }
                  />
                  <TooltipContent>{t('production.nodes.removeFromRoll')}</TooltipContent>
                </Tooltip>
              </>
            )}
          </div>
          {chatOpen && (
            <form
              className="animate-in fade-in slide-in-from-top-1 absolute top-full left-0 z-50 mt-1.5 flex w-64 items-center gap-1 rounded-xl border border-border/70 bg-popover/90 p-1 shadow-lg backdrop-blur-xl duration-150"
              onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                sendToAgent()
              }}
            >
              <Input
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return
                  event.stopPropagation()
                  setChatOpen(false)
                }}
                aria-label={t('production.nodes.agentMessage')}
                placeholder={t('production.nodes.agentPlaceholder')}
                className="h-7 min-w-0 flex-1 bg-background/70 text-xs placeholder:text-muted-foreground/50 focus-visible:border-input focus-visible:ring-0"
              />
              <Button
                type="submit"
                variant="ghost"
                size="icon-xs"
                aria-label={t('production.nodes.sendToAgent')}
                title={t('production.nodes.sendToAgent')}
                disabled={!draft.trim()}
                onClick={(event) => event.stopPropagation()}
              >
                <ArrowUp />
              </Button>
            </form>
          )}
        </NodeToolbar>
      )}
      <div
        data-testid={`${testId}-title-row`}
        className="mb-2 flex h-7 min-w-0 items-center gap-2 px-2"
      >
        <div className="flex min-w-0 flex-1 items-center justify-start gap-2">
          {titleIcon !== undefined && (
            <span
              aria-hidden="true"
              className={cn(
                'flex size-4 shrink-0 items-center justify-center text-muted-foreground/80 transition-colors duration-150 group-hover/flow:text-foreground [&_svg]:size-3.5',
                selected && 'text-foreground',
              )}
            >
              {titleIcon}
            </span>
          )}
          {typeof title === 'string' ? (
            <span className="min-w-0 truncate text-xs leading-4 font-normal text-foreground">
              {title}
            </span>
          ) : (
            <div className="flex min-w-0 max-w-full items-center">{title}</div>
          )}
          {titleMeta !== undefined && titleMeta !== '' && (
            <span className="max-w-28 shrink-0 truncate text-[10px] leading-3 text-muted-foreground/75">
              {titleMeta}
            </span>
          )}
        </div>
        {titleAccessory !== undefined && (
          <div className="ml-auto flex shrink-0 items-center">{titleAccessory}</div>
        )}
      </div>
      <div
        data-testid={`${testId}-surface`}
        className="dl-flow-card relative w-full"
      >
        {children}
      </div>
      {floatingBelow}
    </div>
  )
}

function NodeMediaAction({
  label,
  testId,
  onClick,
  children,
}: {
  label: string
  testId: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
      <IconTooltipButton
        label={label}
        size="icon"
        data-testid={testId}
        className="nodrag pointer-events-none size-14 rounded-full border-white/20! bg-black/40! text-white! opacity-0 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-[opacity,scale,background-color] duration-150 ease-out group-hover/flow:pointer-events-auto group-hover/flow:opacity-100 hover:scale-105 hover:bg-black/60! focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-white/40"
        onClick={(event) => {
          event.stopPropagation()
          onClick()
        }}
      >
        {children}
      </IconTooltipButton>
    </div>
  )
}

function NodeShell({
  title,
  titleMeta,
  titleAccessory,
  tone,
  children,
  testId,
  header,
  contentClassName,
  toolbarActions,
  toolbarPersistent,
  selected,
  agentReference,
  floatingBelow,
  style,
}: {
  title: string
  titleMeta?: string
  titleAccessory?: React.ReactNode
  tone: 'roll' | 'set' | 'character' | 'shoot'
  children: React.ReactNode
  testId: string
  header?: React.ReactNode
  contentClassName?: string
  toolbarActions?: React.ReactNode
  toolbarPersistent?: boolean
  selected?: boolean | undefined
  agentReference: AgentNodeReference
  floatingBelow?: React.ReactNode
  style?: CSSProperties | undefined
}) {
  const titleIcon =
    tone === 'roll' ? <Clapperboard className="size-3.5" /> : <VideoCamera className="size-3.5" />
  return (
    <FlowNodeFrame
      testId={testId}
      selected={selected}
      agentReference={agentReference}
      title={title}
      titleMeta={titleMeta}
      titleAccessory={titleAccessory}
      titleIcon={titleIcon}
      toolbarActions={toolbarActions}
      toolbarPersistent={toolbarPersistent ?? false}
      floatingBelow={floatingBelow}
      style={style}
      className={cn(
        'w-80',
        tone === 'roll' && 'w-[47.5rem]',
      )}
    >
      {header !== undefined && (
        <div className="border-b border-border/60 px-3 py-2">{header}</div>
      )}
      <div className={cn('flex flex-col gap-2 px-3 py-2.5', contentClassName)}>
        {children}
      </div>
    </FlowNodeFrame>
  )
}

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

const nodeChrome =
  'rounded-lg border border-border/60 bg-background/60 px-2.5 py-2 text-xs'

const nodeInputPortRail =
  'absolute top-1/2 right-full z-30 flex translate-x-[calc(1rem+11px)] -translate-y-1/2 flex-col items-end pr-4 transition-transform duration-200 ease-out group-data-[flow-expanded=true]/flow:translate-x-0'

type ImageAspectRatio = NonNullable<ProductionImageNode['aspectRatio']>

const IMAGE_ASPECT_RATIOS: readonly ImageAspectRatio[] = ['1:1', '16:9', '9:16', '4:3', '3:4']

const IMAGE_INPUT_TYPES = [
  { kind: 'text', labelKey: 'production.nodes.textInput', Icon: TextT },
  { kind: 'image', labelKey: 'production.nodes.imageInput', Icon: ImageIcon },
  { kind: 'character', labelKey: 'production.nodes.characterInput', Icon: Users },
  { kind: 'set', labelKey: 'production.nodes.setInput', Icon: Park },
  { kind: 'prop', labelKey: 'production.nodes.propInput', Icon: Package },
] as const satisfies readonly {
  kind: FlowInputKind
  labelKey: string
  Icon: typeof ImageIcon
}[]

type ConnectedImageReference = {
  sourceId: string
  name: string
  typeLabel: string
  imageUrl: string
  assetIds: string[]
}

function FlowSourceHandle({ className }: { className?: string }) {
  const { nearNodeId, connecting } = useProductionFlow()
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

function NodeInputPort({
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
  testIdPrefix: 'image' | 'text' | 'shoot' | 'shot'
  nodeId: string
  kind: FlowInputKind | 'roll'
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

function ImageInputPort({
  nodeId,
  kind,
  label,
  current,
  total,
  connected,
  revealed,
  rowIndex,
  rowCount,
}: {
  nodeId: ProductionImageNodeId
  kind: FlowInputKind
  label: string
  current: number
  total: number
  connected: boolean
  revealed: boolean
  rowIndex: number
  rowCount: number
}) {
  const input = IMAGE_INPUT_TYPES.find((item) => item.kind === kind)!
  return (
    <NodeInputPort
      testIdPrefix="image"
      nodeId={nodeId}
      kind={kind}
      label={label}
      Icon={input.Icon}
      current={current}
      total={total}
      connected={connected}
      revealed={revealed}
      rowIndex={rowIndex}
      rowCount={rowCount}
    />
  )
}

const TEXT_INPUT_TYPES = [
  { kind: 'text', labelKey: 'production.nodes.textInput', Icon: TextT },
  { kind: 'image', labelKey: 'production.nodes.imageInput', Icon: ImageIcon },
  { kind: 'character', labelKey: 'production.nodes.characterInput', Icon: Users },
  { kind: 'set', labelKey: 'production.nodes.setInput', Icon: Park },
  { kind: 'prop', labelKey: 'production.nodes.propInput', Icon: Package },
] as const satisfies readonly {
  kind: FlowInputKind
  labelKey: string
  Icon: typeof ImageIcon
}[]

function aspectRatioGlyphSize(
  ratio: ImageAspectRatio,
  maxSize: number,
): { width: number; height: number } {
  const [width = 1, height = 1] = ratio.split(':').map(Number)
  const scale = maxSize / Math.max(width, height)
  return {
    width: Math.round(width * scale * 100) / 100,
    height: Math.round(height * scale * 100) / 100,
  }
}

function AspectRatioGlyph({
  ratio,
  className,
}: {
  ratio: ImageAspectRatio
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      data-aspect-ratio-glyph={ratio}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-[8px] bg-muted/55 p-1.5 text-muted-foreground',
        className,
      )}
    >
      <span
        className="rounded-[2px] bg-current"
        style={aspectRatioGlyphSize(ratio, 12)}
      />
    </span>
  )
}

/** Fallback width in character cells; modern browsers also use field-sizing. */
function titleTextUnits(value: string): number {
  let units = 0
  for (const char of value) {
    units += (char.codePointAt(0) ?? 0) > 0x2e80 ? 2 : 1
  }
  return Math.max(4, units + 1)
}

function ImageReferenceChip({
  imageUrl,
  name,
  typeLabel,
  removeLabel,
  glass,
  onRemove,
}: {
  imageUrl: string
  name: string
  typeLabel: string
  removeLabel: string
  glass: boolean
  onRemove(): void
}) {
  return (
    <div
      className={cn(
        'group/ref nodrag relative flex h-8 shrink-0 items-center rounded-lg border p-0.5 transition-colors duration-[250ms]',
        glass
          ? 'border-white/15 bg-white/8 text-white group-hover/ref:bg-white/14'
          : 'border-border/70 bg-background/75 text-foreground group-hover/ref:bg-muted',
      )}
      title={name}
    >
      <span className="flex size-7 shrink-0 items-center justify-center">
        <img
          src={imageUrl}
          alt=""
          className="size-7 rounded-md object-cover transition-[width,height] duration-[250ms] ease-out group-hover/ref:size-6"
        />
      </span>
      <span className="flex max-w-0 flex-col justify-center overflow-hidden whitespace-nowrap opacity-0 transition-[max-width,opacity] duration-[250ms] ease-out group-hover/ref:max-w-36 group-hover/ref:opacity-100 group-focus-within/ref:max-w-36 group-focus-within/ref:opacity-100">
        <span className="truncate px-2 text-[11px] leading-[14px] font-medium">{name}</span>
        <span className={cn('truncate px-2 text-[9px] leading-3', glass ? 'text-white/55' : 'text-muted-foreground')}>
          {typeLabel}
        </span>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={removeLabel}
        title={removeLabel}
        className={cn(
          'pointer-events-none absolute -top-1.5 -left-1.5 size-4 rounded-full border p-0 opacity-0 shadow-sm transition-[opacity,background-color,color] duration-150 group-hover/ref:pointer-events-auto group-hover/ref:opacity-100 group-focus-within/ref:pointer-events-auto group-focus-within/ref:opacity-100',
          glass
            ? 'border-white/25! bg-neutral-950/80! text-white hover:bg-neutral-900! hover:text-white'
            : 'border-border! bg-background! text-foreground hover:bg-muted! hover:text-foreground',
        )}
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
      >
        <X className="size-2.5" />
      </Button>
    </div>
  )
}

function SimpleReferenceChip({
  name,
  typeLabel,
  Icon,
  removeLabel,
  onRemove,
}: {
  name: string
  typeLabel: string
  Icon: typeof ImageIcon
  removeLabel: string
  onRemove(): void
}) {
  return (
    <div
      className="group/ref nodrag relative flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-border/70 bg-background/75 px-2 text-foreground transition-colors duration-150 group-hover/ref:bg-muted"
      title={name}
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-28 truncate text-[11px] font-medium">{name}</span>
      <span className="text-[9px] text-muted-foreground">{typeLabel}</span>
      <Button
        type="button"
        variant="secondary"
        size="icon-xs"
        aria-label={removeLabel}
        title={removeLabel}
        className="pointer-events-none absolute -top-1.5 -left-1.5 size-4 rounded-full border border-border p-0 opacity-0 shadow-md transition-opacity duration-150 group-hover/ref:pointer-events-auto group-hover/ref:opacity-100 group-focus-within/ref:pointer-events-auto group-focus-within/ref:opacity-100"
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
      >
        <X className="size-2.5" />
      </Button>
    </div>
  )
}

function GenerateNodeButton({
  label,
  title,
  busy,
  disabled,
  glass,
  testId,
  onClick,
}: {
  label: string
  title?: string
  busy: boolean
  disabled: boolean
  glass: boolean
  testId?: string
  onClick: React.MouseEventHandler<HTMLButtonElement>
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      aria-label={label}
      title={title}
      data-testid={testId}
      disabled={disabled}
      className={cn(
        'ml-auto size-9 rounded-full [&_svg]:size-4',
        glass
          ? 'bg-white! text-black! shadow-[0_2px_12px_rgba(0,0,0,0.25)] hover:bg-white/90! disabled:bg-white/55!'
          : 'bg-primary! text-primary-foreground! hover:bg-primary/85!',
      )}
      onClick={onClick}
    >
      {busy ? <Loader2 className="animate-spin" /> : <ArrowUp weight="bold" />}
    </Button>
  )
}

/** User-owned image: upload or generate from text, with only explicitly selected references. */
export function ImageFlowNode({
  data,
  selected,
}: {
  data: { nodeId: ProductionImageNodeId }
  selected?: boolean | undefined
}) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const {
    session,
    entityStore,
    assetStore,
    settings,
    currentRoll,
    imageGen,
    scene,
    removeNode,
    references,
  } = flow
  const imageNodes = useMemo(
    () =>
      [...(currentRoll.roll.imageNodes ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      ),
    [currentRoll.roll.imageNodes],
  )
  const textNodes = useMemo(
    () =>
      [...(currentRoll.roll.textNodes ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      ),
    [currentRoll.roll.textNodes],
  )
  const node = imageNodes.find((item) => item.id === data.nodeId)
  const isUploadNode = node?.kind === 'upload'
  const isCompositeNode = node?.kind === 'composite'
  const isGenerationNode = !isUploadNode && !isCompositeNode
  const imageKind = isCompositeNode ? 'composite' : isUploadNode ? 'upload' : 'generate'
  const defaultNameLabel = productionImageDefaultName(imageNodes, data.nodeId)
  const defaultName = defaultNameLabel ? t(defaultNameLabel.key, defaultNameLabel.params) : ''
  const [nameDraft, setNameDraft] = useState(node?.name || defaultName)
  const [editingName, setEditingName] = useState(false)
  const nameDirty = useRef(false)
  const cancelNameRef = useRef(false)
  const nameNodeId = useRef(data.nodeId)
  const [draft, setDraft] = useState(node?.prompt ?? '')
  const draftDirty = useRef(false)
  const draftNodeId = useRef(data.nodeId)
  const [uploading, setUploading] = useState(false)
  const uploadInput = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<(file: File) => void>(() => {})
  const inpaintOpen = !isCompositeNode && flow.inpaintNodeId === data.nodeId
  const [inpaintPrompt, setInpaintPrompt] = useState('')
  const [inpaintSubmitting, setInpaintSubmitting] = useState(false)
  const [hasMask, setHasMask] = useState(false)
  const [brushPercent, setBrushPercent] = useState(6)
  const [imageCardRatio, setImageCardRatio] = useState<string | null>(null)
  const imagePreviewRef = useRef<React.ComponentRef<typeof ImageArea>>(null)
  const maskEditor = useRef<ImageInpaintCanvasHandle>(null)
  const imageState = imageGen?.stateForRef(data.nodeId)
  const busy = uploading || inpaintSubmitting || imageState?.activeJob != null
  const supportsInpaint =
    !isCompositeNode &&
    imageGen?.supportsMask === true &&
    node?.imageAssetId !== undefined
  const handleMaskChange = useCallback((next: boolean) => setHasMask(next), [])
  const maxReferences = imageGen?.maxReferences ?? 0
  const referenceAssetIds = node?.referenceAssetIds ?? []
  const referenceCandidates = imageNodes.flatMap((candidate) => {
    const assetId = candidate.imageAssetId
    if (!assetId || candidate.id === data.nodeId) return []
    const fallbackName = productionImageDefaultName(imageNodes, candidate.id)
    return [{
      assetId,
      nodeId: candidate.id,
      label:
        candidate.name?.trim() ||
        (fallbackName ? t(fallbackName.key, fallbackName.params) : ''),
      imageUrl: assetStore.url(assetId),
    }]
  })
  const connectedReferences: ConnectedImageReference[] = (node?.referenceNodeIds ?? []).flatMap(
    (sourceId) => {
      const separator = sourceId.indexOf(':')
      if (separator <= 0) return []
      const kind = sourceId.slice(0, separator)
      const id = sourceId.slice(separator + 1)
      if (kind === 'image') {
        const source = imageNodes.find((candidate) => candidate.id === id)
        if (!source?.imageAssetId) return []
        const fallbackName = productionImageDefaultName(imageNodes, source.id)
        return [{
          sourceId,
          name:
            source.name?.trim() ||
            (fallbackName ? t(fallbackName.key, fallbackName.params) : ''),
          typeLabel: t('production.nodes.imageInput'),
          imageUrl: assetStore.url(source.imageAssetId),
          assetIds: [source.imageAssetId],
        }]
      }
      if (kind === 'character') {
        const character = entityStore.getCharacter(id as CharacterId)
        const assetIds = [character?.avatarAssetId, character ? characterLookAssetId(character, 'reference') : undefined].filter(
          (assetId): assetId is string => assetId !== undefined,
        )
        if (!character || assetIds.length === 0) return []
        return [{
          sourceId,
          name: character.name,
          typeLabel: t('production.nodes.characterInput'),
          imageUrl: assetStore.url(assetIds[0]!),
          assetIds,
        }]
      }
      if (kind === 'set') {
        const set = entityStore.getSet(id as SetId)
        const assetIds = [
          set?.imageAssetId,
          set?.multiViewAssetId,
          set?.topViewAssetId,
        ].filter((assetId): assetId is string => assetId !== undefined)
        if (!set || assetIds.length === 0) return []
        return [{
          sourceId,
          name: set.name,
          typeLabel: t('production.nodes.setInput'),
          imageUrl: assetStore.url(assetIds[0]!),
          assetIds,
        }]
      }
      if (kind === 'prop') {
        const prop = entityStore.getProp(id as PropId)
        if (!prop?.imageAssetId) return []
        return [{
          sourceId,
          name: prop.name,
          typeLabel: t('production.nodes.propInput'),
          imageUrl: assetStore.url(prop.imageAssetId),
          assetIds: [prop.imageAssetId],
        }]
      }
      return []
    },
  )
  const connectedAssetIds = new Set(connectedReferences.flatMap((reference) => reference.assetIds))
  const connectedTextNodes = (node?.referenceNodeIds ?? []).flatMap((sourceId) => {
    if (!sourceId.startsWith('text:')) return []
    const source = textNodes.find((candidate) => candidate.id === sourceId.slice('text:'.length))
    return source ? [source] : []
  })
  const effectivePrompt = [
    draft.trim(),
    ...connectedTextNodes.map((source) => source.text.trim()).filter(Boolean),
  ]
    .filter(Boolean)
    .join('\n\n')
  const countForInput = (kind: FlowInputKind) => ({
    current: (node?.referenceNodeIds ?? []).filter((sourceId) =>
      sourceId.startsWith(`${kind}:`),
    ).length,
    total:
      kind === 'text'
        ? textNodes.length
        : kind === 'image'
        ? referenceCandidates.length
        : kind === 'character'
          ? references.characters.length
          : kind === 'set'
            ? references.sets.length
            : references.props.length,
  })
  const removeReferenceNode = (sourceId: string) => {
    if (!node) return
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return
    const next = patchProductionImageNode(latest, node.id, {
      referenceNodeIds: (node.referenceNodeIds ?? []).filter((id) => id !== sourceId),
    })
    if (next) session.upsertProductionRoll(next)
  }
  const manualReferences = referenceAssetIds
    .filter((assetId) => !connectedAssetIds.has(assetId))
    .map((assetId) => {
    const sourceIndex = imageNodes.findIndex((candidate) => candidate.imageAssetId === assetId)
    const source = sourceIndex >= 0 ? imageNodes[sourceIndex] : undefined
    const fallbackName = source ? productionImageDefaultName(imageNodes, source.id) : null
    return {
      key: `asset:${assetId}`,
      assetId,
      label:
        source?.name?.trim() ||
        (fallbackName
          ? t(fallbackName.key, fallbackName.params)
          : t('production.nodes.referenceImage')),
      imageUrl: assetStore.url(assetId),
      typeLabel: t('production.nodes.referenceImage'),
      onRemove: () => toggleReference(assetId),
    }
  })
  const activeReferences = [
    ...connectedReferences.map((reference) => ({
      key: reference.sourceId,
      label: reference.name,
      typeLabel: reference.typeLabel,
      imageUrl: reference.imageUrl,
      onRemove: () => removeReferenceNode(reference.sourceId),
    })),
    ...manualReferences,
  ]

  useEffect(() => {
    if (nameNodeId.current !== data.nodeId) {
      nameNodeId.current = data.nodeId
      nameDirty.current = false
      setEditingName(false)
    }
    if (!nameDirty.current) setNameDraft(node?.name || defaultName)
  }, [data.nodeId, defaultName, node?.name])

  useEffect(() => {
    if (draftNodeId.current !== data.nodeId) {
      draftNodeId.current = data.nodeId
      draftDirty.current = false
    }
    if (!draftDirty.current) setDraft(node?.prompt ?? '')
  }, [data.nodeId, node?.prompt])

  useEffect(() => {
    if (inpaintOpen) return
    setInpaintPrompt('')
    setHasMask(false)
  }, [inpaintOpen])

  useEffect(() => {
    setImageCardRatio(null)
  }, [node?.imageAssetId])

  useEffect(() => {
    if (!isUploadNode || selected !== true) return
    const handlePaste = (event: ClipboardEvent) => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('input, textarea, [contenteditable="true"]')
      ) {
        return
      }
      const files = [
        ...Array.from(event.clipboardData?.files ?? []),
        ...Array.from(event.clipboardData?.items ?? []).flatMap((item) => {
          if (item.kind !== 'file' || !item.type.startsWith('image/')) return []
          const file = item.getAsFile()
          return file ? [file] : []
        }),
      ]
      const image = files.find((file) => file.type.startsWith('image/'))
      if (!image) return
      event.preventDefault()
      uploadRef.current(image)
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [isUploadNode, selected])

  if (!node) return null

  const versions = productionImageVersions(node)
  const rollAspectRatio = rollShootSettings(currentRoll.roll, settings).aspectRatio
  const fallbackAspectRatio: ImageAspectRatio =
    rollAspectRatio !== undefined && rollAspectRatio !== 'adaptive'
      ? rollAspectRatio
      : '1:1'
  const aspectRatio = node.aspectRatio ?? fallbackAspectRatio
  const currentVersionIndex = Math.max(
    0,
    node.imageAssetId ? versions.indexOf(node.imageAssetId) : 0,
  )

  const applyPatch = (
    patch: Parameters<typeof patchProductionImageNode>[2],
    expectedOperationId?: string,
  ) => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return null
    const next = patchProductionImageNode(latest, node.id, patch, expectedOperationId)
    if (next) session.upsertProductionRoll(next)
    return next
  }

  const commitName = () => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    const current = latest?.imageNodes?.find((item) => item.id === node.id)
    if (!latest || !current) return
    const name = nameDraft.trim()
    if ((current.name ?? '') === name) {
      nameDirty.current = false
      setNameDraft(name || defaultName)
      return
    }
    const next = patchProductionImageNode(latest, node.id, { name })
    if (next) {
      nameDirty.current = false
      session.upsertProductionRoll(next)
    }
  }

  const cancelNameEditing = () => {
    cancelNameRef.current = true
    nameDirty.current = false
    setNameDraft(node?.name || defaultName)
    setEditingName(false)
  }

  const commitPrompt = () => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    const current = latest?.imageNodes?.find((item) => item.id === node.id)
    if (!latest || !current) return
    if (current.prompt === draft) {
      draftDirty.current = false
      return
    }
    const next = patchProductionImageNode(latest, node.id, { prompt: draft })
    if (next) {
      draftDirty.current = false
      session.upsertProductionRoll(next)
    }
  }

  const toggleReference = (assetId: string) => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    const current = latest?.imageNodes?.find((item) => item.id === node.id)
    if (!latest || !current) return
    const selected = current.referenceAssetIds ?? []
    const isSelected = selected.includes(assetId)
    if (!isSelected && selected.length >= maxReferences) {
      toast.info(t('production.nodes.referenceLimit', { count: maxReferences }))
      return
    }
    const referenceAssetIds = isSelected
      ? selected.filter((id) => id !== assetId)
      : [...selected, assetId]
    const next = patchProductionImageNode(latest, node.id, { referenceAssetIds })
    if (next) session.upsertProductionRoll(next)
  }

  const selectVersion = (assetId: string) => {
    if (busy || assetId === node.imageAssetId) return
    applyPatch({ imageAssetId: assetId })
  }

  const selectAspectRatio = (value: string) => {
    if (busy || !IMAGE_ASPECT_RATIOS.includes(value as ImageAspectRatio)) return
    applyPatch({ aspectRatio: value as ImageAspectRatio })
  }

  const upload = async (file: File) => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest || busy) return
    const touched = patchProductionImageNode(latest, node.id, {})
    if (!touched) return
    const expectedOperationId = touched.imageNodes?.find((item) => item.id === node.id)?.operationId
    if (expectedOperationId === undefined) return
    session.upsertProductionRoll(touched)
    setUploading(true)
    try {
      const { assetId } = await assetStore.upload(file, 'production_image')
      const current = session.getProductionRoll(currentRoll.roll.id)
      if (!current) return
      const next = patchProductionImageNode(current, node.id, { imageAssetId: assetId }, expectedOperationId)
      if (next) session.upsertProductionRoll(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('production.nodes.imageUploadFailed'))
    } finally {
      setUploading(false)
    }
  }
  uploadRef.current = (file) => void upload(file)

  const commitGeneratedAsset = (
    targetNodeId: ProductionImageNodeId,
    assetId: string,
    expectedOperationId: string,
  ) => {
    const current = session.getProductionRoll(currentRoll.roll.id)
    if (!current) return
    const next = patchProductionImageNode(
      current,
      targetNodeId,
      { imageAssetId: assetId },
      expectedOperationId,
    )
    if (next) session.upsertProductionRoll(next)
  }

  const generate = async () => {
    const prompt = effectivePrompt
    if (!isGenerationNode || !prompt || busy || !imageGen?.capabilitiesReady) return
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return
    const touched = patchProductionImageNode(latest, node.id, { prompt: draft })
    if (!touched) return
    const touchedNode = touched.imageNodes?.find((item) => item.id === node.id)
    const expectedOperationId = touchedNode?.operationId
    if (expectedOperationId === undefined) return
    const explicitReferenceAssetIds = [
      ...new Set([
        ...connectedReferences.flatMap((reference) => reference.assetIds),
        ...(touchedNode?.referenceAssetIds ?? []),
      ]),
    ].slice(0, Math.max(0, maxReferences))
    session.upsertProductionRoll(touched)
    draftDirty.current = false
    try {
      const job = await imageGen.createJob({
        prompt,
        ...(explicitReferenceAssetIds.length > 0
          ? { mode: 'image_to_image' as const, referenceAssetIds: explicitReferenceAssetIds }
          : { mode: 'text_to_image' as const }),
        size: imageSizeForAspectRatio(aspectRatio),
        targetAssetType: 'production_image',
        refId: node.id,
        binding: {
          entity: 'productionImage',
          entityId: node.id,
          rollId: currentRoll.roll.id,
          sceneId: scene.sceneId,
          expectedOperationId,
        },
      }, { agent: false })
      const assetId = job.assetIds?.[0]
      if (job.status !== 'succeeded' || assetId === undefined) return
      commitGeneratedAsset(node.id, assetId, expectedOperationId)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('production.nodes.imageGenFailed'),
      )
    }
  }

  const exitInpaint = () => flow.closeInpaint(node.id)

  const applyInpaint = async () => {
    const prompt = inpaintPrompt.trim()
    const sourceAssetId = node.imageAssetId
    if (
      prompt === '' ||
      busy ||
      !supportsInpaint ||
      sourceAssetId === undefined ||
      !imageGen?.capabilitiesReady
    ) {
      return
    }
    setInpaintSubmitting(true)
    try {
      const mask = await maskEditor.current?.exportMask()
      if (!mask) {
        toast.info(t('production.nodes.inpaintNeedsMask'))
        return
      }
      const { assetId: maskAssetId } = await assetStore.upload(mask.blob, 'production_image')
      const latest = session.getProductionRoll(currentRoll.roll.id)
      if (!latest) return

      const resultNodeId = createId('pimage') as ProductionImageNodeId
      const expectedOperationId = createId('pimageop')
      const now = Date.now()
      const resultNode: ProductionImageNode = {
        id: resultNodeId,
        name: t('production.nodes.inpaintResultName', {
          index: (latest.imageNodes?.length ?? 0) + 1,
        }),
        kind: 'generate',
        prompt,
        aspectRatio,
        createdAt: now,
        updatedAt: now,
        operationId: expectedOperationId,
      }
      session.upsertProductionRoll({
        ...latest,
        imageNodes: [...(latest.imageNodes ?? []), resultNode],
      })

      try {
        const job = await imageGen.createJob({
          prompt,
          mode: 'edit',
          referenceAssetIds: [sourceAssetId],
          maskAssetId,
          size: { width: mask.width, height: mask.height },
          targetAssetType: 'production_image',
          refId: resultNodeId,
          binding: {
            entity: 'productionImage',
            entityId: resultNodeId,
            rollId: latest.id,
            sceneId: scene.sceneId,
            expectedOperationId,
          },
        }, { agent: false })
        const assetId = job.assetIds?.[0]
        if (job.status === 'succeeded' && assetId !== undefined) {
          commitGeneratedAsset(resultNodeId, assetId, expectedOperationId)
        }
        exitInpaint()
      } catch (error) {
        const current = session.getProductionRoll(currentRoll.roll.id)
        if (current) {
          session.upsertProductionRoll({
            ...current,
            imageNodes: (current.imageNodes ?? []).filter((item) => item.id !== resultNodeId),
          })
        }
        throw error
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('production.nodes.inpaintFailed'))
    } finally {
      setInpaintSubmitting(false)
    }
  }

  const renderReferenceChips = (glass: boolean) =>
    activeReferences.length > 0 ? (
      <div
        className="flex min-h-8 flex-wrap items-center gap-1 px-1 pt-0.5"
        data-testid={`image-reference-chips-${node.id}`}
      >
        {activeReferences.map((reference) => (
          <ImageReferenceChip
            key={reference.key}
            imageUrl={reference.imageUrl}
            name={reference.label}
            typeLabel={reference.typeLabel}
            removeLabel={t('production.nodes.removeReference', { name: reference.label })}
            glass={glass}
            onRemove={reference.onRemove}
          />
        ))}
      </div>
    ) : null

  const renderAspectRatioPicker = () => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={t('production.nodes.imageAspectRatio')}
            title={t('production.nodes.imageAspectRatio')}
            data-testid={`image-aspect-ratio-${node.id}`}
            className="h-7 min-w-14 gap-1.5 rounded-full border border-border/55 bg-background/45 px-2.5 text-[13px] font-medium tabular-nums text-muted-foreground hover:bg-muted! hover:text-foreground!"
          />
        }
      >
        <span>{aspectRatio}</span>
        <CaretDown className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={8}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        collisionPadding={8}
        className="min-w-28"
      >
        <DropdownMenuRadioGroup value={aspectRatio} onValueChange={selectAspectRatio}>
          {IMAGE_ASPECT_RATIOS.map((ratio) => (
            <DropdownMenuRadioItem
              key={ratio}
              value={ratio}
              closeOnClick
              data-testid={`image-aspect-option-${node.id}-${ratio}`}
              className="gap-2 text-xs"
            >
              <AspectRatioGlyph ratio={ratio} className="text-muted-foreground" />
              {ratio}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const toolbarActions =
    isGenerationNode || node.imageAssetId !== undefined ? (
      <>
        {isGenerationNode && renderAspectRatioPicker()}
        {node.imageAssetId !== undefined && (
          <>
            {isGenerationNode && (
              <span
                role="separator"
                aria-orientation="vertical"
                className="h-5 w-px shrink-0 bg-border/80"
              />
            )}
            <IconTooltipButton
              label={t('media.imageArea.preview')}
              size="icon-sm"
              aria-haspopup="dialog"
              data-testid={`image-preview-${node.id}`}
              className="size-7 rounded-full [&_svg]:size-[18px]"
              onClick={(event) => {
                event.stopPropagation()
                imagePreviewRef.current?.openPreview()
              }}
            >
              <Expand />
            </IconTooltipButton>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('production.nodes.editImage')}
              title={t('production.nodes.editImage')}
              data-testid={`image-edit-${node.id}`}
              disabled={busy}
              className="size-7 rounded-full [&_svg]:size-[18px]"
              onClick={(event) => {
                event.stopPropagation()
                flow.openImageEditor(node.id)
              }}
            >
              <Stack data-image-action-icon="stack" />
            </Button>
            {!isCompositeNode && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('production.nodes.inpaint')}
                aria-pressed={inpaintOpen}
                title={supportsInpaint
                  ? t('production.nodes.inpaint')
                  : t('production.nodes.inpaintUnsupported')}
                disabled={busy || !supportsInpaint}
                className="size-7 rounded-full aria-pressed:bg-muted aria-pressed:text-foreground [&_svg]:size-[18px]"
                onClick={(event) => {
                  event.stopPropagation()
                  if (node.imageAssetId !== undefined) flow.openInpaint(node.id, node.imageAssetId)
                }}
              >
                <PaintBrush />
              </Button>
            )}
          </>
        )}
      </>
    ) : undefined

  const generateLabel = node.imageAssetId
    ? t('production.nodes.regenerateImage')
    : t('production.nodes.generateImage')
  const renderGenerateControls = (glass: boolean) => (
    <div className="mt-0.5 flex h-9 items-center gap-0.5 px-0.5">
      <GenerateNodeButton
        label={generateLabel}
        title={generateLabel}
        busy={busy}
        disabled={busy || !imageGen?.capabilitiesReady || !effectivePrompt}
        glass={glass}
        onClick={() => void generate()}
      />
    </div>
  )

  const renderUploadButton = (glass: boolean) => {
    const label = node.imageAssetId
      ? t('production.nodes.replaceImage')
      : t('production.nodes.uploadImage')
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        aria-label={label}
        title={label}
        data-testid={`image-upload-trigger-${node.id}`}
        className={cn(
          'nodrag h-8 gap-1.5 rounded-full px-2.5 text-[11px]',
          glass
            ? 'border border-white/15 bg-white/8 text-white hover:bg-white/14! hover:text-white!'
            : 'border border-border/70 bg-background/75 text-foreground hover:bg-muted! hover:text-foreground!',
        )}
        onClick={() => uploadInput.current?.click()}
      >
        <Upload className="size-3.5" />
        {label}
      </Button>
    )
  }

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      setImageCardRatio(`${image.naturalWidth} / ${image.naturalHeight}`)
    }
  }

  const inpaintApplyLabel = t('production.nodes.inpaintApply')
  const inpaintBrushLabel = t('production.nodes.inpaintBrushSize')
  const brushPreviewSize = Math.min(
    18,
    Math.max(4, Math.round(4 + ((brushPercent - 2) / 16) * 14)),
  )
  const inpaintPanel = !isCompositeNode && inpaintOpen && (
    <div
      data-testid={`image-inpaint-surface-${node.id}`}
      role="group"
      aria-label={t('production.nodes.inpaint')}
      className="nodrag nowheel mt-2 flex flex-col rounded-2xl border border-border/70 bg-card/90 p-1.5 text-card-foreground shadow-[0_8px_24px_-10px_rgba(0,0,0,0.45)] backdrop-blur-xl"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <Textarea
        data-testid={`image-inpaint-prompt-${node.id}`}
        value={inpaintPrompt}
        disabled={busy}
        aria-label={t('production.nodes.inpaintPrompt')}
        placeholder={t('production.nodes.inpaintPromptPlaceholder')}
        className="max-h-[4.5rem] min-h-8 resize-none overflow-y-auto border-0 bg-transparent! px-2.5 py-1.5 text-[13px] leading-5 shadow-none focus-visible:ring-0 md:text-[13px]"
        rows={1}
        onChange={(event) => setInpaintPrompt(event.target.value)}
      />
      <div className="mt-0.5 flex h-9 items-center gap-0.5 px-0.5">
        <label title={inpaintBrushLabel} className="flex h-7 items-center gap-2 px-2 text-muted-foreground">
          <span
            aria-hidden="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full border border-dashed border-border/80 bg-background/35"
          >
            <span
              data-testid={`image-inpaint-brush-preview-${node.id}`}
              className="rounded-full bg-foreground transition-[width,height] duration-150 ease-out"
              style={{ width: `${brushPreviewSize}px`, height: `${brushPreviewSize}px` }}
            />
          </span>
          <input
            type="range"
            min={2}
            max={18}
            step={1}
            value={brushPercent}
            disabled={busy}
            aria-label={inpaintBrushLabel}
            aria-valuetext={`${brushPercent}%`}
            className="h-7 w-16 cursor-pointer accent-foreground disabled:cursor-default disabled:opacity-50"
            onChange={(event) => setBrushPercent(Number(event.target.value))}
          />
        </label>
        <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border/80" />
        <IconTooltipButton
          label={t('production.nodes.inpaintUndo')}
          disabled={!hasMask || busy}
          className="rounded-full"
          onClick={() => maskEditor.current?.undo()}
        >
          <ArrowCounterClockwise />
        </IconTooltipButton>
        <IconTooltipButton
          label={t('production.nodes.inpaintClear')}
          disabled={!hasMask || busy}
          className="rounded-full"
          onClick={() => maskEditor.current?.clear()}
        >
          <Trash2 />
        </IconTooltipButton>
        <IconTooltipButton
          label={t('production.nodes.inpaintCancel')}
          className="rounded-full"
          onClick={exitInpaint}
        >
          <X />
        </IconTooltipButton>
        <GenerateNodeButton
          label={inpaintApplyLabel}
          title={inpaintApplyLabel}
          busy={inpaintSubmitting}
          disabled={busy || !hasMask || !inpaintPrompt.trim()}
          glass={false}
          onClick={() => void applyInpaint()}
        />
      </div>
    </div>
  )

  return (
    <FlowNodeFrame
      testId={`flow-image-node-${node.id}`}
      selected={selected}
      onRemove={() => removeNode(`image:${node.id}`)}
      toolbarActions={toolbarActions}
      floatingBelow={inpaintPanel}
      agentReference={{
        type: 'production-node', nodeType: 'image', label: t('production.nodes.imageNode'), entityId: node.id,
        episodeId: currentRoll.roll.episodeId, sceneId: scene.sceneId, rollId: currentRoll.roll.id,
      }}
      title={
        editingName ? (
          <Input
            autoFocus
            aria-label={t('production.nodes.imageName')}
            size={titleTextUnits(nameDraft)}
            value={nameDraft}
            {...NO_SUGGESTIONS}
            className="nodrag -mx-1 h-5 w-auto min-w-0 max-w-64 rounded-md border border-border/80 bg-muted/70! px-1 py-0 text-xs leading-4 font-normal text-foreground shadow-none [field-sizing:content] focus-visible:border-border focus-visible:ring-0 md:text-xs"
            onChange={(event) => {
              nameDirty.current = true
              setNameDraft(event.target.value)
            }}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => {
              if (cancelNameRef.current) {
                cancelNameRef.current = false
                return
              }
              commitName()
              setEditingName(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                cancelNameEditing()
                return
              }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button
            type="button"
            aria-label={`${t('production.nodes.imageName')}: ${nameDraft.trim() || defaultName}`}
            data-testid={`image-name-trigger-${node.id}`}
            className="nodrag -mx-1 w-auto min-w-0 max-w-64 cursor-text truncate rounded-md px-1 py-0.5 text-left text-xs leading-4 font-normal text-foreground transition-colors duration-150 hover:bg-muted/75 focus-visible:bg-muted/75 focus-visible:outline-none"
            onDoubleClick={(event) => {
              event.stopPropagation()
              cancelNameRef.current = false
              setEditingName(true)
            }}
          >
            {nameDraft.trim() || defaultName}
          </button>
        )
      }
      titleIcon={
        isCompositeNode ? (
          <Stack
            data-testid={`image-kind-icon-${node.id}`}
            data-image-kind={imageKind}
            data-image-icon="stack"
            className="size-3.5"
          />
        ) : (
          <ImageIcon
            data-testid={`image-kind-icon-${node.id}`}
            data-image-kind={imageKind}
            data-image-icon="image"
            className="size-3.5"
          />
        )
      }
      titleMeta={inpaintOpen ? t('production.nodes.inpaint') : undefined}
      className="group/image w-80"
    >
      {!isUploadNode && (
        <div className={cn(nodeInputPortRail, 'gap-3')}>
          {IMAGE_INPUT_TYPES.map((input, index) => {
            const count = countForInput(input.kind)
            return (
              <ImageInputPort
                key={input.kind}
                nodeId={node.id}
                kind={input.kind}
                label={t(input.labelKey)}
                current={count.current}
                total={count.total}
                connected={count.current > 0}
                revealed={flow.nearNodeId === `image:${node.id}` || flow.connecting}
                rowIndex={index}
                rowCount={IMAGE_INPUT_TYPES.length}
              />
            )
          })}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <div
          data-testid={`image-card-frame-${node.id}`}
          className="relative w-full"
          style={{ aspectRatio: imageCardRatio ?? '1 / 1' }}
        >
          {node.imageAssetId ? (
            <>
              <ImageArea
                ref={imagePreviewRef}
                imageUrl={assetStore.url(node.imageAssetId)}
                alt={t('production.nodes.imageRefAlt')}
                onImageLoad={handleImageLoad}
                showPreviewButton={false}
                previewImages={versions.map((assetId, index) => ({
                  url: assetStore.url(assetId),
                  alt: t('production.nodes.imageVersion', { index: index + 1 }),
                }))}
                className="h-full w-full overflow-hidden rounded-[calc(1.5rem-1px)] bg-muted"
              />
              {isCompositeNode && !busy && (
                <NodeMediaAction
                  label={t('production.nodes.editImage')}
                  testId={`image-edit-center-${node.id}`}
                  onClick={() => flow.openImageEditor(node.id)}
                >
                  <Stack className="size-5" />
                </NodeMediaAction>
              )}
              {inpaintOpen && (
                <ImageInpaintCanvas
                  ref={maskEditor}
                  imageUrl={assetStore.url(node.imageAssetId)}
                  brushPercent={brushPercent}
                  disabled={busy}
                  onMaskChange={handleMaskChange}
                />
              )}
              {isGenerationNode && !inpaintOpen && (
                <div
                  data-testid={`image-prompt-surface-${node.id}`}
                  className={cn(
                    'nodrag absolute inset-x-2 bottom-2 z-10 transition-[opacity,transform] duration-150 ease-out',
                    busy
                      ? 'pointer-events-auto translate-y-0 opacity-100'
                      : 'pointer-events-none translate-y-1 opacity-0 group-hover/image:pointer-events-auto group-hover/image:translate-y-0 group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:translate-y-0 group-focus-within/image:opacity-100',
                  )}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <div className="group/surface rounded-2xl border border-white/10 bg-neutral-950/20 p-1.5 text-white shadow-[0_12px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-neutral-950/45">
                    <div className="opacity-50 transition-opacity duration-150 ease-out group-hover/surface:opacity-100 group-focus-within/surface:opacity-100">
                      {renderReferenceChips(true)}
                      <Textarea
                        value={draft}
                        disabled={busy}
                        aria-label={t('production.nodes.imagePrompt')}
                        placeholder={t('production.nodes.imagePromptPlaceholder')}
                        className="nodrag nowheel max-h-20 min-h-8 resize-none overflow-y-auto border-0 bg-transparent px-2.5 py-1.5 text-[13px] leading-5 text-white shadow-none placeholder:text-white/45 focus-visible:border-0 focus-visible:ring-0 disabled:opacity-70"
                        rows={1}
                        onChange={(event) => {
                          draftDirty.current = true
                          setDraft(event.target.value)
                        }}
                        onBlur={commitPrompt}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                          event.preventDefault()
                          void generate()
                        }}
                      />
                      {renderGenerateControls(true)}
                    </div>
                  </div>
                </div>
              )}
              {isUploadNode && !inpaintOpen && (
                <div
                  data-testid={`image-upload-surface-${node.id}`}
                  className={cn(
                    'nodrag absolute inset-x-2 bottom-2 z-10 transition-[opacity,transform] duration-150 ease-out',
                    busy
                      ? 'pointer-events-auto translate-y-0 opacity-100'
                      : 'pointer-events-none translate-y-1 opacity-0 group-hover/image:pointer-events-auto group-hover/image:translate-y-0 group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:translate-y-0 group-focus-within/image:opacity-100',
                  )}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <div className="group/surface flex items-center justify-center rounded-2xl border border-white/10 bg-neutral-950/20 p-1.5 text-white shadow-[0_12px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-neutral-950/45">
                    <div className="opacity-50 transition-opacity duration-150 ease-out group-hover/surface:opacity-100 group-focus-within/surface:opacity-100">
                      {renderUploadButton(true)}
                    </div>
                  </div>
                </div>
              )}
              {versions.length > 1 && !inpaintOpen && (
                <div
                  data-testid={`image-version-strip-${node.id}`}
                  className="nodrag pointer-events-none absolute inset-x-2 top-full z-20 flex justify-center pt-1.5 opacity-0 transition-opacity duration-150 group-hover/image:pointer-events-auto group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:opacity-100"
                >
                  <div className="group/version-strip flex items-center rounded-full border border-border/70 bg-card/55 px-1.5 py-1 text-card-foreground shadow-[0_8px_24px_-10px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-card/90">
                    <div
                      data-testid={`image-version-strip-content-${node.id}`}
                      className="flex items-center gap-1 opacity-50 transition-opacity duration-150 ease-out group-hover/version-strip:opacity-100 group-focus-within/version-strip:opacity-100"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('production.nodes.previousVersion')}
                        disabled={busy || currentVersionIndex <= 0}
                        className="size-5 rounded-full"
                        onClick={() => selectVersion(versions[currentVersionIndex - 1]!)}
                      >
                        <ChevronLeft />
                      </Button>
                      <div className="flex items-center gap-1">
                        {versions.map((assetId, index) => (
                          <button
                            key={assetId}
                            type="button"
                            disabled={busy}
                            aria-label={t('production.nodes.imageVersion', { index: index + 1 })}
                            aria-pressed={assetId === node.imageAssetId}
                            title={t('production.nodes.imageVersion', { index: index + 1 })}
                            className={cn(
                              'size-6 overflow-hidden rounded-lg border border-border/70 transition-[opacity,box-shadow,transform] duration-150 hover:scale-105 disabled:opacity-40',
                              assetId === node.imageAssetId
                                ? 'opacity-100 ring-2 ring-foreground/70 ring-offset-2 ring-offset-card'
                                : 'opacity-55 hover:opacity-100',
                            )}
                            onClick={() => selectVersion(assetId)}
                          >
                            <img
                              src={assetStore.url(assetId)}
                              alt=""
                              className="size-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                      <span className="px-1 text-[10px] tabular-nums text-muted-foreground">
                        {currentVersionIndex + 1}/{versions.length}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('production.nodes.nextVersion')}
                        disabled={busy || currentVersionIndex >= versions.length - 1}
                        className="size-5 rounded-full"
                        onClick={() => selectVersion(versions[currentVersionIndex + 1]!)}
                      >
                        <ChevronRight />
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div
              data-testid={`image-empty-state-${node.id}`}
              className="relative flex h-full flex-col overflow-hidden bg-transparent"
            >
              <div className="relative z-10 flex min-h-0 flex-1 flex-col">
                {isGenerationNode ? (
                  <>
                    <Textarea
                      data-testid={`image-empty-prompt-${node.id}`}
                      value={draft}
                      disabled={busy}
                      aria-label={t('production.nodes.imagePrompt')}
                      placeholder={t('production.nodes.imagePromptPlaceholder')}
                      className="min-h-24 flex-1 resize-none rounded-none border-0 bg-transparent! px-3 pt-3 pb-4 text-sm leading-6 shadow-none placeholder:text-muted-foreground/55 focus-visible:border-0 focus-visible:ring-0"
                      onChange={(event) => {
                        draftDirty.current = true
                        setDraft(event.target.value)
                      }}
                      onBlur={commitPrompt}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        void generate()
                      }}
                    />
                    <div
                      data-testid={`image-empty-footer-${node.id}`}
                      className="relative z-10 shrink-0 px-2 pb-2"
                    >
                      {renderReferenceChips(false)}
                      <div
                        data-testid={`image-empty-controls-${node.id}`}
                        className="pointer-events-none translate-y-1 opacity-0 transition-[opacity,transform] duration-150 group-hover/image:pointer-events-auto group-hover/image:translate-y-0 group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:translate-y-0 group-focus-within/image:opacity-100"
                      >
                        {renderGenerateControls(false)}
                      </div>
                    </div>
                  </>
                ) : isUploadNode && (
                  <>
                    <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                      <span className="flex size-10 items-center justify-center rounded-full border border-border/60 bg-muted/45 text-muted-foreground">
                        <Upload className="size-4" />
                      </span>
                      <p className="text-xs font-medium text-foreground">
                        {t('production.nodes.uploadImageCard')}
                      </p>
                      <p className="max-w-56 text-[11px] leading-4 text-muted-foreground/75">
                        {t('production.nodes.uploadImageHint')}
                      </p>
                    </div>
                    <div
                      data-testid={`image-upload-footer-${node.id}`}
                      className="relative z-10 flex shrink-0 items-center justify-center px-2 pb-2"
                    >
                      {renderUploadButton(false)}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          {isUploadNode && (
            <input
              ref={uploadInput}
              type="file"
              accept="image/*"
              disabled={busy}
              data-testid={`image-upload-input-${node.id}`}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void upload(file)
              }}
            />
          )}
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title={t('production.nodes.genFailed')}
            message={imageState.failedJob.error?.message ?? t('script.mentionCard.retryLater')}
            onRetry={() => void generate()}
          />
        )}
      </div>
      <FlowSourceHandle />
    </FlowNodeFrame>
  )
}

/** User-owned text node for prompt composition and production notes. */
export function TextFlowNode({
  data,
  selected,
}: {
  data: { nodeId: ProductionTextNodeId }
  selected?: boolean | undefined
}) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const { session, assetStore, entityStore, references, scene, currentRoll, removeNode } = flow
  const textNodes = useMemo(
    () =>
      [...(currentRoll.roll.textNodes ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      ),
    [currentRoll.roll.textNodes],
  )
  const imageNodes = useMemo(
    () =>
      [...(currentRoll.roll.imageNodes ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      ),
    [currentRoll.roll.imageNodes],
  )
  const node = textNodes.find((item) => item.id === data.nodeId)
  const nodeIndex = textNodes.findIndex((item) => item.id === data.nodeId)
  const defaultName = t('production.textDefaultName', { index: Math.max(0, nodeIndex) + 1 })
  const [nameDraft, setNameDraft] = useState(node?.name || defaultName)
  const [editingName, setEditingName] = useState(false)
  const nameDirty = useRef(false)
  const cancelNameRef = useRef(false)
  const nameNodeId = useRef(data.nodeId)
  const [draft, setDraft] = useState(node?.text ?? '')
  const draftDirty = useRef(false)
  const draftNodeId = useRef(data.nodeId)
  const [referencePickerOpen, setReferencePickerOpen] = useState(false)
  const [expandedEditorOpen, setExpandedEditorOpen] = useState(false)
  const expandTextRef = useRef<HTMLButtonElement>(null)
  const expandedTextRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (nameNodeId.current !== data.nodeId) {
      nameNodeId.current = data.nodeId
      nameDirty.current = false
      setEditingName(false)
    }
    if (!nameDirty.current) setNameDraft(node?.name || defaultName)
  }, [data.nodeId, defaultName, node?.name])

  useEffect(() => {
    if (draftNodeId.current !== data.nodeId) {
      draftNodeId.current = data.nodeId
      draftDirty.current = false
    }
    if (!draftDirty.current) setDraft(node?.text ?? '')
  }, [data.nodeId, node?.text])

  useEffect(() => {
    setReferencePickerOpen(false)
    setExpandedEditorOpen(false)
  }, [data.nodeId])

  if (!node) return null

  const format = node.format ?? 'plain'
  const sourceIds = node.referenceNodeIds ?? []
  const applyPatch = (patch: Parameters<typeof patchProductionTextNode>[2]) => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return null
    const next = patchProductionTextNode(latest, node.id, patch)
    if (next) session.upsertProductionRoll(next)
    return next
  }
  const commitName = () => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    const current = latest?.textNodes?.find((item) => item.id === node.id)
    if (!latest || !current) return
    const name = nameDraft.trim()
    if ((current.name ?? '') === name) {
      nameDirty.current = false
      setNameDraft(name || defaultName)
      return
    }
    const next = patchProductionTextNode(latest, node.id, { name })
    if (next) {
      session.upsertProductionRoll(next)
      nameDirty.current = false
    }
  }
  const cancelNameEditing = () => {
    cancelNameRef.current = true
    nameDirty.current = false
    setNameDraft(node.name || defaultName)
    setEditingName(false)
  }
  const updateDraft = (text: string) => {
    draftDirty.current = true
    setDraft(text)
  }
  const commitText = () => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    const current = latest?.textNodes?.find((item) => item.id === node.id)
    if (!latest || !current) return
    if (current.text === draft) {
      draftDirty.current = false
      return
    }
    const next = patchProductionTextNode(latest, node.id, { text: draft })
    if (next) {
      draftDirty.current = false
      session.upsertProductionRoll(next)
    }
  }
  const toggleReference = (sourceId: string) => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return
    const next = setProductionTextReferenceNode(
      latest,
      node.id,
      sourceId,
      !sourceIds.includes(sourceId),
    )
    if (next && next !== latest) session.upsertProductionRoll(next)
  }
  const countForInput = (kind: FlowInputKind) => ({
    current: sourceIds.filter((sourceId) => sourceId.startsWith(`${kind}:`)).length,
    total:
      kind === 'text'
        ? Math.max(0, textNodes.length - 1)
        : kind === 'image'
          ? imageNodes.length
          : kind === 'character'
            ? references.characters.length
            : kind === 'set'
              ? references.sets.length
              : references.props.length,
  })
  const connectedReferences = sourceIds.flatMap((sourceId) => {
    const separator = sourceId.indexOf(':')
    if (separator <= 0) return []
    const kind = sourceId.slice(0, separator)
    const id = sourceId.slice(separator + 1)
    if (kind === 'text') {
      const source = textNodes.find((candidate) => candidate.id === id)
      if (!source) return []
      const index = textNodes.indexOf(source)
      return [{
        sourceId,
        name: source.name?.trim() || t('production.textDefaultName', { index: index + 1 }),
        typeLabel: t('production.nodes.textInput'),
        Icon: TextT,
        imageUrl: null,
      }]
    }
    if (kind === 'image') {
      const source = imageNodes.find((candidate) => candidate.id === id)
      if (!source) return []
      const fallbackName = productionImageDefaultName(imageNodes, source.id)
      return [{
        sourceId,
        name:
          source.name?.trim() ||
          (fallbackName ? t(fallbackName.key, fallbackName.params) : ''),
        typeLabel: t('production.nodes.imageInput'),
        Icon: ImageIcon,
        imageUrl: source.imageAssetId ? assetStore.url(source.imageAssetId) : null,
      }]
    }
    if (kind === 'character') {
      const source = entityStore.getCharacter(id as CharacterId)
      if (!source) return []
      return [{
        sourceId,
        name: source.name,
        typeLabel: t('production.nodes.characterInput'),
        Icon: Users,
        imageUrl: source.avatarAssetId ? assetStore.url(source.avatarAssetId) : null,
      }]
    }
    if (kind === 'set') {
      const source = entityStore.getSet(id as SetId)
      if (!source) return []
      return [{
        sourceId,
        name: source.name,
        typeLabel: t('production.nodes.setInput'),
        Icon: Park,
        imageUrl: source.imageAssetId ? assetStore.url(source.imageAssetId) : null,
      }]
    }
    if (kind === 'prop') {
      const source = entityStore.getProp(id as PropId)
      if (!source) return []
      return [{
        sourceId,
        name: source.name,
        typeLabel: t('production.nodes.propInput'),
        Icon: Package,
        imageUrl: source.imageAssetId ? assetStore.url(source.imageAssetId) : null,
      }]
    }
    return []
  })
  const pickerSources = [
    ...imageNodes.map((source) => {
      const fallbackName = productionImageDefaultName(imageNodes, source.id)
      return {
        sourceId: `image:${source.id}`,
        name:
          source.name?.trim() ||
          (fallbackName ? t(fallbackName.key, fallbackName.params) : ''),
        typeLabel: t('production.nodes.imageInput'),
        Icon: ImageIcon,
        imageUrl: source.imageAssetId ? assetStore.url(source.imageAssetId) : null,
      }
    }),
    ...textNodes
      .filter((source) => source.id !== node.id)
      .map((source, index) => ({
        sourceId: `text:${source.id}`,
        name:
          source.name?.trim() ||
          t('production.textDefaultName', { index: index + 1 }),
        typeLabel: t('production.nodes.textInput'),
        Icon: TextT,
        imageUrl: null,
      })),
  ]
  const agentReference: AgentNodeReference = {
    type: 'production-node',
    nodeType: 'text',
    label: t('production.nodes.textNode'),
    entityId: node.id,
    episodeId: currentRoll.roll.episodeId,
    sceneId: scene.sceneId,
    rollId: currentRoll.roll.id,
  }
  const sendToAgent = () => {
    const text = draft.trim()
    if (!text) return
    requestAgentPrompt({ text, references: [agentReference] })
  }

  return (
    <FlowNodeFrame
      testId={`flow-text-node-${node.id}`}
      selected={selected}
      onRemove={() => removeNode(`text:${node.id}`)}
      toolbarActions={
        <IconTooltipButton
          ref={expandTextRef}
          label={t('production.nodes.expandTextEditor')}
          size="icon-sm"
          aria-haspopup="dialog"
          data-testid={`text-expand-${node.id}`}
          className="size-7 rounded-full [&_svg]:size-[18px]"
          onClick={(event) => {
            event.stopPropagation()
            setExpandedEditorOpen(true)
          }}
        >
          <Expand />
        </IconTooltipButton>
      }
      title={
        editingName ? (
          <Input
            autoFocus
            aria-label={t('production.nodes.textName')}
            size={titleTextUnits(nameDraft)}
            value={nameDraft}
            {...NO_SUGGESTIONS}
            className="nodrag -mx-1 h-5 w-auto min-w-0 max-w-64 rounded-md border border-border/80 bg-muted/70! px-1 py-0 text-xs leading-4 font-normal text-foreground shadow-none [field-sizing:content] focus-visible:border-border focus-visible:ring-0 md:text-xs"
            onChange={(event) => {
              nameDirty.current = true
              setNameDraft(event.target.value)
            }}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => {
              if (cancelNameRef.current) {
                cancelNameRef.current = false
                return
              }
              commitName()
              setEditingName(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                cancelNameEditing()
                return
              }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button
            type="button"
            aria-label={`${t('production.nodes.textName')}: ${nameDraft.trim() || defaultName}`}
            data-testid={`text-name-trigger-${node.id}`}
            className="nodrag -mx-1 w-auto min-w-0 max-w-64 cursor-text truncate rounded-md px-1 py-0.5 text-left text-xs leading-4 font-normal text-foreground transition-colors duration-150 hover:bg-muted/75 focus-visible:bg-muted/75 focus-visible:outline-none"
            onDoubleClick={(event) => {
              event.stopPropagation()
              cancelNameRef.current = false
              setEditingName(true)
            }}
          >
            {nameDraft.trim() || defaultName}
          </button>
        )
      }
      titleIcon={<TextT className="size-3.5" />}
      titleMeta={format === 'markdown' ? 'MD' : 'TXT'}
      agentReference={agentReference}
      className="group/text w-80"
    >
      <div className={cn(nodeInputPortRail, 'gap-2.5')}>
        {TEXT_INPUT_TYPES.map((input, index) => {
          const count = countForInput(input.kind)
          return (
            <NodeInputPort
              key={input.kind}
              testIdPrefix="text"
              nodeId={node.id}
              kind={input.kind}
              label={t(input.labelKey)}
              Icon={input.Icon}
              current={count.current}
              total={count.total}
              connected={count.current > 0}
              revealed={flow.nearNodeId === `text:${node.id}` || flow.connecting}
              rowIndex={index}
              rowCount={TEXT_INPUT_TYPES.length}
              gapPx={10}
            />
          )
        })}
      </div>
      <div className="flex min-h-[17rem] flex-col" data-testid={`text-node-card-${node.id}`}>
        {connectedReferences.length > 0 && (
          <div className="flex min-h-10 flex-wrap items-start gap-1 px-3 pt-3">
            {connectedReferences.map((reference) =>
              reference.imageUrl ? (
                <ImageReferenceChip
                  key={reference.sourceId}
                  imageUrl={reference.imageUrl}
                  name={reference.name}
                  typeLabel={reference.typeLabel}
                  removeLabel={t('production.nodes.removeReference', { name: reference.name })}
                  glass={false}
                  onRemove={() => toggleReference(reference.sourceId)}
                />
              ) : (
                <SimpleReferenceChip
                  key={reference.sourceId}
                  name={reference.name}
                  typeLabel={reference.typeLabel}
                  Icon={reference.Icon}
                  removeLabel={t('production.nodes.removeReference', { name: reference.name })}
                  onRemove={() => toggleReference(reference.sourceId)}
                />
              ),
            )}
          </div>
        )}
        <Textarea
          data-testid={`text-node-content-${node.id}`}
          value={draft}
          aria-label={t('production.nodes.textContent')}
          placeholder={t('production.nodes.textPlaceholder')}
          rows={7}
          className="nodrag min-h-[12rem] flex-1 resize-none rounded-none border-0 bg-transparent! px-3 pt-3 pb-2 text-sm leading-6 shadow-none placeholder:text-muted-foreground/50 focus-visible:border-0 focus-visible:ring-0"
          onChange={(event) => updateDraft(event.target.value)}
          onBlur={commitText}
        />
        <div className="mt-auto flex h-10 items-center gap-0.5 px-2 pb-2">
          <Popover open={referencePickerOpen} onOpenChange={setReferencePickerOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('production.nodes.addReference')}
                  title={t('production.nodes.addReference')}
                  data-testid={`text-reference-picker-${node.id}`}
                  className="size-8 rounded-full text-muted-foreground hover:bg-muted! hover:text-foreground!"
                />
              }
            >
              <Paperclip />
            </PopoverTrigger>
            <PopoverContent side="top" align="start" sideOffset={8} className="w-64 p-2">
              <PopoverTitle className="px-1 text-xs">
                {t('production.nodes.referenceNodes')}
              </PopoverTitle>
              <div className="mt-2 flex max-h-60 flex-col gap-0.5 overflow-y-auto">
                {pickerSources.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                    {t('production.nodes.noReferenceNodes')}
                  </p>
                ) : (
                  pickerSources.map((source) => {
                    const selected = sourceIds.includes(source.sourceId)
                    const Icon = source.Icon
                    return (
                      <button
                        key={source.sourceId}
                        type="button"
                        aria-pressed={selected}
                        data-testid={`text-reference-option-${source.sourceId}`}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted"
                        onClick={() => toggleReference(source.sourceId)}
                      >
                        {source.imageUrl ? (
                          <img src={source.imageUrl} alt="" className="size-7 rounded-md object-cover" />
                        ) : (
                          <span className="flex size-7 items-center justify-center rounded-md bg-muted">
                            <Icon className="size-3.5 text-muted-foreground" />
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{source.name}</span>
                          <span className="block text-[10px] text-muted-foreground">
                            {source.typeLabel}
                          </span>
                        </span>
                        {selected ? (
                          <Check className="size-3.5 shrink-0" />
                        ) : (
                          <Plus className="size-3.5 shrink-0" />
                        )}
                      </button>
                    )
                  })
                )}
              </div>
            </PopoverContent>
          </Popover>
          <div className="ml-auto flex h-7 items-center rounded-lg bg-muted/65 p-0.5">
            {(['plain', 'markdown'] as const).map((value) => (
              <Button
                key={value}
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-pressed={format === value}
                aria-label={value === 'plain' ? 'TXT' : 'Markdown'}
                className={cn(
                  'h-6 rounded-md px-2 text-[10px] font-medium',
                  format === value
                    ? 'bg-background text-foreground shadow-sm hover:bg-background!'
                    : 'text-muted-foreground hover:bg-background/60! hover:text-foreground!',
                )}
                onClick={() => applyPatch({ format: value })}
              >
                {value === 'plain' ? 'TXT' : 'MD'}
              </Button>
            ))}
          </div>
          <span className="px-1 text-[10px] tabular-nums text-muted-foreground/70">
            {draft.length}
          </span>
          <Button
            type="button"
            size="icon-sm"
            aria-label={t('production.nodes.sendToAgent')}
            title={t('production.nodes.sendToAgent')}
            disabled={!draft.trim()}
            className="size-8 rounded-full bg-primary! text-primary-foreground! hover:bg-primary/85!"
            onClick={sendToAgent}
          >
            <ArrowUp weight="bold" />
          </Button>
        </div>
      </div>
      <FlowSourceHandle />
      <Dialog
        open={expandedEditorOpen}
        onOpenChange={(open) => {
          if (!open) commitText()
          setExpandedEditorOpen(open)
        }}
      >
        <DialogContent
          initialFocus={expandedTextRef}
          finalFocus={expandTextRef}
          overlayClassName="bg-black/55"
          className="flex h-[min(38rem,calc(100dvh-3rem))] w-[calc(100%-2rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 motion-reduce:animate-none"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
            <TextT className="size-4 shrink-0 text-muted-foreground" />
            <DialogTitle className="min-w-0 flex-1 truncate text-sm">
              {nameDraft.trim() || defaultName}
            </DialogTitle>
            <DialogClose
              variant="ghost"
              size="icon-sm"
              aria-label={t('media.imageArea.close')}
              title={t('media.imageArea.close')}
              className="rounded-full"
            >
              <X />
            </DialogClose>
          </div>
          <Textarea
            ref={expandedTextRef}
            value={draft}
            aria-label={t('production.nodes.textContent')}
            placeholder={t('production.nodes.textPlaceholder')}
            className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent! px-4 py-3 text-sm leading-6 shadow-none focus-visible:ring-0"
            onChange={(event) => updateDraft(event.target.value)}
          />
        </DialogContent>
      </Dialog>
    </FlowNodeFrame>
  )
}

/** 批量提交时的请求并发上限；真正执行由服务端队列按剧目限制为 2。 */
const BATCH_IMAGE_CONCURRENCY = 2

/** 单张与批量生图共用同一请求链，确保 references、binding 与同步回填一致。 */
async function generateProductionShotImage(
  flow: ProductionFlowContextValue,
  shot: ProductionShot,
  t: TFunction,
): Promise<void> {
  const { session, entityStore, settings, set, imageGen, scene, currentRoll, references } = flow
  if (!imageGen?.capabilitiesReady) return
  const prompt = resolveInlineMentionText(shot.text, shot.mentions, entityStore, {
    missingCharacter: 'skip',
  })
  const roll = currentRoll.roll
  const extraImages = productionImageReferences(roll, { nodeIds: shot.referenceNodeIds ?? [] }).map(
    ({ assetId, label }) => ({ assetId, label: t(label.key, label.params ?? {}) }),
  )
  const shootSettings = rollShootSettings(roll, settings)
  const referenceMode = rollReferenceMode(roll)
  const {
    ids: referenceAssetIds,
    labels,
    characters,
    truncated,
    note,
  } = collectProductionShotReferences({
    extraImages,
    sets: references.sets,
    mentions: shot.mentions,
    dictionary: entityStore,
    maxReferences: imageGen.maxReferences,
  })
  const aspectRatio = shootSettings.aspectRatio
  const createdJob = await imageGen.createJob({
    prompt,
    ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
    referenceMissingPolicy: 'skip',
    referenceMode: 'manual',
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    size: imageSizeForAspectRatio(aspectRatio),
    targetAssetType: 'production_shot',
    refId: shot.id,
    binding: { entity: 'productionShot', entityId: shot.id, sceneId: scene.sceneId },
    brief: {
      ...(shootSettings.artStyle !== undefined && shootSettings.artStyle !== ''
        ? { artStyle: shootSettings.artStyle }
        : {}),
      ...(set ? { set: set.name } : {}),
      ...(characters.length > 0 ? { characters } : {}),
      ...(labels.length > 0 ? { references: labels } : {}),
      ...(note !== undefined ? { note } : {}),
    },
  }, { agent: referenceMode === 'agent' || aspectRatio === 'adaptive' })
  const actualReferences = createdJob.request.referenceAssetIds ?? []
  const planningNote = createdJob.request.brief?.note
  if (truncated) {
    toast.info(t(
      extraImages.length > 0
        ? 'production.toast.shotReferenceTruncated'
        : 'production.toast.referenceTruncated',
    ))
  } else if (
    shot.mentions?.length &&
    (actualReferences.length === 0 || noteKind(planningNote) !== undefined)
  ) {
    toast.info(t('production.toast.noReferences'))
  }
  // 同步 provider 立即成功:直接落槽;异步 provider 由 binding 回填监听写。
  const assetId = createdJob.assetIds?.[0]
  if (createdJob.status === 'succeeded' && assetId !== undefined) {
    const latest = session.getProductionShot(shot.id)
    if (latest && latest.imageAssetId !== assetId) {
      session.upsertProductionShot({ ...latest, imageAssetId: assetId })
    }
  }
}

/** 分镜卡(胶片节点内部,非独立 flow 节点):文本(可编辑、@角色/道具 mention)
 *  + 自己的分镜图 + 时长展示 + 直接删除。 */
function ShotCard({ shot, index }: { shot: ProductionShot; index: number }) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const { session, entityStore, assetStore, imageGen } = flow
  const imageState = imageGen?.stateForRef(shot.id)
  const busy = imageState?.activeJob != null
  const hasImage = shot.imageAssetId !== undefined
  const generateLabel = t(hasImage ? 'production.nodes.regenShotImage' : 'production.nodes.genShotImage')
  const inputTypeLabel = t('production.nodes.imageInput')
  const { roll } = flow.currentRoll
  const imageNodes = roll.imageNodes ?? []
  const referenceNodeIds = shot.referenceNodeIds ?? []
  const connectedCount = imageNodes.filter((node) => referenceNodeIds.includes(`image:${node.id}`)).length
  const shotReferences = referenceNodeIds.flatMap((sourceId) => {
    if (!sourceId.startsWith('image:')) return []
    const nodeId = sourceId.slice('image:'.length)
    const node = imageNodes.find((candidate) => candidate.id === nodeId)
    if (!node?.imageAssetId) return []
    const fallbackName = productionImageDefaultName(imageNodes, node.id)
    return [{
      sourceId,
      name:
        node.name?.trim() ||
        (fallbackName ? t(fallbackName.key, fallbackName.params) : ''),
      imageUrl: assetStore.url(node.imageAssetId),
    }]
  })

  const commitText = (text: string, mentions: InlineMention[]) => {
    const latest = session.getProductionShot(shot.id)
    if (!latest) return
    if (
      latest.text === text &&
      JSON.stringify(latest.mentions ?? []) === JSON.stringify(mentions)
    ) {
      return
    }
    session.upsertProductionShot({ ...latest, text, mentions })
  }

  const durationSec = (shot.durationMs ?? 0) / 1000

  const remove = () => session.deleteProductionShot(shot.id)

  const removeReference = (sourceId: string) => {
    const latest = session.getProductionShot(shot.id)
    if (!latest) return
    session.upsertProductionShot({
      ...latest,
      referenceNodeIds: (latest.referenceNodeIds ?? []).filter((id) => id !== sourceId),
    })
  }

  /** 分镜图链:点击直接以分镜文本(mention 回填名字)为提示词出图,无弹窗。 */
  const generate = () => generateProductionShotImage(flow, shot, t)

  return (
    <div
      data-testid={`flow-shot-${shot.id}`}
      className={cn(
        'group/shot relative isolate grid min-h-52 grid-cols-[minmax(0,1fr)_250px] gap-4 rounded-[18px] px-4 py-4',
      )}
    >
      <div className={cn(nodeInputPortRail, 'mr-3')}>
        <NodeInputPort
          testIdPrefix="shot"
          nodeId={shot.id}
          kind="image"
          handleId={shotReferenceHandleId(shot.id)}
          label={inputTypeLabel}
          Icon={ImageIcon}
          current={connectedCount}
          total={imageNodes.length}
          connected={connectedCount > 0}
          revealed={flow.nearNodeId === 'roll' || flow.connecting}
        />
      </div>
      <span
        aria-hidden="true"
        data-testid={`flow-shot-glass-${shot.id}`}
        className={cn(
          'pointer-events-none absolute inset-0 scale-[0.96] rounded-[18px] border border-transparent bg-transparent opacity-0 shadow-none backdrop-blur-md',
          'transition-[transform,opacity,background-color,border-color,box-shadow] duration-200 ease-out',
          'group-hover/shot:scale-100 group-hover/shot:border-border/70 group-hover/shot:bg-background/55 group-hover/shot:opacity-100 group-hover/shot:shadow-[0_16px_48px_-20px_rgba(0,0,0,0.45)]',
          'group-focus-within/shot:scale-100 group-focus-within/shot:border-border/70 group-focus-within/shot:bg-background/55 group-focus-within/shot:opacity-100 group-focus-within/shot:shadow-[0_16px_48px_-20px_rgba(0,0,0,0.45)]',
        )}
      />
      <div className="relative z-10 flex min-w-0 flex-col">
        <div className="mb-2 flex items-center gap-1.5">
          <span
            aria-label={t('production.nodes.shotNumber', { index })}
            data-testid={`flow-shot-number-${shot.id}`}
            className={cn(
              'inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-[10px] font-semibold tabular-nums',
              segmentColor(index - 1).segment,
            )}
          >
            {index}
          </span>
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] tabular-nums',
              durationSec < SEGMENT_MIN_SEC ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            <Clock className="size-3" aria-hidden="true" />
            {durationSec}s
          </span>
          <span className="flex-1" />
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('production.nodes.deleteShot', { index })}
            title={t('production.nodes.deleteShot', { index })}
            className="nodrag text-muted-foreground hover:text-destructive"
            data-testid={`flow-shot-remove-${shot.id}`}
            onClick={remove}
          >
            <Trash2 />
          </Button>
        </div>
        {/* nodrag:在文本里划选/点 @ 弹窗不能触发节点拖拽。 */}
        <div className="nodrag nowheel flow-shot-editor max-h-32 overflow-y-auto overscroll-contain">
          <ShotDescriptionEditor
            description={shot.text}
            mentions={shot.mentions ?? []}
            dictionary={entityStore}
            onCommit={commitText}
          />
        </div>
        <span className="mt-auto flex items-center gap-1 pt-2 text-[10px] text-muted-foreground/60">
          <AtSign className="size-3" aria-hidden="true" />
          {t('production.nodes.reference')}
        </span>
      </div>
      <div data-testid={`flow-shot-image-${shot.id}`} className="relative z-10 self-start">
        <div className="relative">
          <ImageArea
            imageUrl={shot.imageAssetId !== undefined ? assetStore.url(shot.imageAssetId) : null}
            alt={t('production.nodes.shotImageAlt', { index })}
            placeholder={t('production.nodes.noImage')}
            className="h-44 w-full overflow-hidden rounded-lg border border-dashed border-border"
            actions={
              <div
                data-testid={`flow-shot-image-actions-${shot.id}`}
                className={cn(
                  'nodrag absolute bottom-2 z-10 flex items-center gap-1.5 transition-[opacity,transform] duration-150 ease-out',
                  'pointer-events-none translate-y-1 opacity-0 group-hover/shot:pointer-events-auto group-hover/shot:translate-y-0 group-hover/shot:opacity-100 group-focus-within/shot:pointer-events-auto group-focus-within/shot:translate-y-0 group-focus-within/shot:opacity-100',
                  shotReferences.length > 0
                    ? 'inset-x-2'
                    : 'right-2',
                )}
              >
                {shotReferences.length > 0 && (
                  <div
                    data-testid={`shot-reference-chips-${shot.id}`}
                    className="nowheel flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain p-1.5 [scrollbar-width:thin]"
                  >
                    {shotReferences.map((reference) => (
                      <ImageReferenceChip
                        key={reference.sourceId}
                        imageUrl={reference.imageUrl}
                        name={reference.name}
                        typeLabel={inputTypeLabel}
                        removeLabel={t('production.nodes.removeReference', { name: reference.name })}
                        glass={false}
                        onRemove={() => removeReference(reference.sourceId)}
                      />
                    ))}
                  </div>
                )}
                <GenerateNodeButton
                  label={generateLabel}
                  title={generateLabel}
                  busy={busy}
                  disabled={!imageGen?.capabilitiesReady || busy}
                  glass={hasImage}
                  testId={`flow-shot-gen-${shot.id}`}
                  onClick={() => void generate().catch(() => {})}
                />
              </div>
            }
          />
          {busy && (
            <div
              data-testid={`flow-shot-progress-${shot.id}`}
              className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 rounded-lg bg-background/70 text-xs text-muted-foreground"
            >
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {t('production.nodes.generating')}
            </div>
          )}
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title={t('production.nodes.genFailed')}
            message={imageState.failedJob.error?.message ?? t('production.nodes.genFailed')}
            onRetry={() => void generate().catch(() => {})}
          />
        )}
      </div>
    </div>
  )
}

function EntityFlowNodeShell({
  testId,
  children,
  selected,
  agentReference,
  onRemove,
  entityRef,
}: {
  testId: string
  children: React.ReactNode
  selected?: boolean | undefined
  agentReference: AgentNodeReference
  onRemove(): void
  entityRef: ProductionEntityRef
}) {
  const { t } = useTranslation()
  const titleIcon =
    entityRef.kind === 'character' ? (
      <Users className="size-3.5" />
    ) : entityRef.kind === 'set' ? (
      <Park className="size-3.5" />
    ) : (
      <Package className="size-3.5" />
    )
  return (
    <FlowNodeFrame
      testId={testId}
      className="w-80"
      selected={selected}
      agentReference={agentReference}
      onRemove={onRemove}
      title={entityRef.entity.name}
      titleIcon={titleIcon}
      titleMeta={productionEntityMeta(entityRef, t)}
    >
      {children}
      <FlowSourceHandle />
    </FlowNodeFrame>
  )
}

/** 场景参考节点:画布内只读阅览卡,编辑与生图仍在场景总览完成。 */
export function SetFlowNode({
  data,
  selected,
}: {
  data: { setId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, assetStore, scene, currentRoll, removeNode } = useProductionFlow()
  const set = entityStore.getSet(data.setId)
  if (!set) return null
  return (
    <EntityFlowNodeShell
      testId={`flow-set-${set.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'set',
        label: set.name,
        entityId: set.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`set:${set.id}`)}
      entityRef={{ kind: 'set', entity: set }}
    >
      <ProductionEntityCard
        kind="set"
        entity={set}
        assetStore={assetStore}
      />
    </EntityFlowNodeShell>
  )
}

/** 角色参考节点:画布内只读阅览卡,可查看形象、定妆照与三视图。 */
export function CharacterFlowNode({
  data,
  selected,
}: {
  data: { characterId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, assetStore, scene, currentRoll, removeNode } = useProductionFlow()
  const character = entityStore.getCharacter(data.characterId)
  if (!character) return null
  return (
    <EntityFlowNodeShell
      testId={`flow-character-${character.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'character',
        label: character.name,
        entityId: character.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`character:${character.id}`)}
      entityRef={{ kind: 'character', entity: character }}
    >
      <ProductionEntityCard
        kind="character"
        entity={character}
        assetStore={assetStore}
      />
    </EntityFlowNodeShell>
  )
}

/** 道具参考节点:画布内只读阅览卡,编辑与生图仍在道具总览完成。 */
export function PropFlowNode({
  data,
  selected,
}: {
  data: { propId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, assetStore, scene, currentRoll, removeNode } = useProductionFlow()
  const prop = entityStore.getProp(data.propId)
  if (!prop) return null
  return (
    <EntityFlowNodeShell
      testId={`flow-prop-${prop.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'prop',
        label: prop.name,
        entityId: prop.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`prop:${prop.id}`)}
      entityRef={{ kind: 'prop', entity: prop }}
    >
      <ProductionEntityCard
        kind="prop"
        entity={prop}
        assetStore={assetStore}
      />
    </EntityFlowNodeShell>
  )
}

/** 卷总时长预算:拖动期间只更新本地草稿,松手才写会话,避免整张画布逐帧重渲染。 */
function RollBudgetControl({
  rollId,
  budgetSec,
  totalSec,
  onCommit,
}: {
  rollId: ProductionRoll['id']
  budgetSec: number
  totalSec: number
  onCommit(value: number): void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<number | null>(null)
  const min = Math.max(1, Math.ceil(totalSec))
  const displaySec = draft ?? budgetSec

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setDraft(null)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <Tooltip delay={150}>
        <TooltipTrigger
          render={
            <PopoverTrigger
              onClick={() => setOpen((value) => !value)}
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t('production.nodes.budgetAria')}
                  className="nodrag h-7 gap-1.5 rounded-full px-2.5 text-[13px] tabular-nums"
                  data-testid={`flow-roll-budget-${rollId}`}
                >
                  <Clock className="size-4" />
                  <span className="inline-block w-6 shrink-0 text-center tabular-nums">{displaySec}s</span>
                  <CaretDown className="size-3.5 opacity-60" />
                </Button>
              }
            />
          }
        />
        <TooltipContent>
          {t('production.nodes.totalDuration')} · {displaySec}s
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        sideOffset={8}
        className="nodrag w-auto border-0 bg-transparent p-0 shadow-none ring-0"
      >
        <InlineSlider
          className="w-64"
          label={t('production.nodes.totalDuration')}
          aria-label={t('production.nodes.budgetAria')}
          min={min}
          max={ROLL_MAX_SEC}
          step={1}
          value={draft ?? Math.max(budgetSec, min)}
          format={(value) => `${value}s`}
          onValueChange={setDraft}
          onValueCommit={(value) => {
            if (value >= totalSec - 1e-6) onCommit(value)
            setDraft(null)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** 胶片节点(当前选中卷):分镜卡列表 + 总时长预算 + 时间轴 + 添加分镜。 */
export function RollFlowNode({ selected }: { selected?: boolean | undefined }) {
  const flow = useProductionFlow()
  const { t, i18n } = useTranslation()
  const { session, scene, currentRoll } = flow
  const { roll, shots } = currentRoll
  const [batchSubmitting, setBatchSubmitting] = useState(false)
  const batchSubmittingRef = useRef(false)
  const nodeId = useNodeId()
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    if (nodeId !== null) updateNodeInternals(nodeId)
  }, [nodeId, shots, updateNodeInternals])

  const budgetSec = rollBudgetSec(roll)
  const totalSec = rollTotalSec(shots)
  const rollNameLabel = rollDisplayName(roll, currentRoll.index)
  // 新分镜至少占 SEGMENT_MIN_SEC:剩余装不下一段时不能再新增(时长按整秒
  // 吸附,即现有分镜加总占满预算)。
  const rollFull = budgetSec - totalSec < SEGMENT_MIN_SEC - 1e-6

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  /** 新增分镜:默认占 SEGMENT_MIN_SEC,时长轴立即生成对应段块,
   *  之后拖分界柄/末尾柄调整。 */
  const addShot = (text: string) => {
    if (rollFull) return
    session.upsertProductionShot({
      id: createId('pshot') as ProductionShot['id'],
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      rollId: roll.id,
      order: shots.length,
      text,
      durationMs: SEGMENT_MIN_SEC * 1000,
      createdAt: Date.now(),
    })
  }

  const missingImageShots = shots.filter(
    (shot) =>
      shot.imageAssetId === undefined && flow.imageGen?.stateForRef(shot.id).activeJob == null,
  )
  const generateImages = async () => {
    if (batchSubmittingRef.current || !flow.imageGen?.capabilitiesReady) return
    batchSubmittingRef.current = true
    setBatchSubmitting(true)
    try {
      const results: PromiseSettledResult<void>[] = []
      await runWithConcurrency(missingImageShots, BATCH_IMAGE_CONCURRENCY, async (shot) => {
        try {
          await generateProductionShotImage(flow, shot, t)
          results.push({ status: 'fulfilled', value: undefined })
        } catch (reason) {
          results.push({ status: 'rejected', reason })
        }
      })
      const failed = results.filter((result) => result.status === 'rejected').length
      if (failed > 0) {
        toast.error(t('production.toast.batchFailed', { failed }))
      } else {
        toast.success(t('production.toast.batchSubmitted', { count: missingImageShots.length }))
      }
    } finally {
      batchSubmittingRef.current = false
      setBatchSubmitting(false)
    }
  }

  const requestSmartShots = () => {
    const contentLanguage = session.getContentLanguage?.()
    const promptLanguage =
      contentLanguage === 'zh-CN' || contentLanguage === 'ja' || contentLanguage === 'ru'
        ? contentLanguage
        : contentLanguage
          ? 'en'
          : i18n.language
    requestAgentPrompt(
      i18n.getFixedT(promptLanguage)('production.agent.smartShots', {
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: roll.id,
        budgetSec,
      }),
    )
  }

  return (
    <>
      <NodeShell
        title={t('production.nodes.rollTitle')}
        tone="roll"
        testId={`flow-roll-node-${roll.id}`}
        selected={selected}
        agentReference={{
          type: 'production-node',
          nodeType: 'roll',
          label: t(rollNameLabel.key, rollNameLabel.params),
          entityId: roll.id,
          episodeId: scene.episodeId,
          sceneId: scene.sceneId,
          rollId: roll.id,
        }}
        toolbarPersistent
        toolbarActions={
          <>
            <RollBudgetControl
              rollId={roll.id}
              budgetSec={budgetSec}
              totalSec={totalSec}
              onCommit={(value) => patchRoll({ budgetSec: value })}
            />
            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-0.5 h-5 w-px shrink-0 bg-border/80"
            />
            <Tooltip delay={150}>
              <TooltipTrigger render={<span className="inline-flex" />}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('production.nodes.addShot')}
                  data-testid="flow-add-shot"
                  className="nodrag size-7 rounded-full [&_svg]:size-[18px]"
                  disabled={rollFull}
                  onClick={() => addShot('')}
                >
                  <Plus />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {rollFull
                  ? t('production.nodes.rollFullTitle', { budget: budgetSec })
                  : t('production.nodes.addShot')}
              </TooltipContent>
            </Tooltip>
            <Tooltip delay={150}>
              <TooltipTrigger render={<span className="inline-flex" />}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('production.nodes.smartShots')}
                  data-testid={`flow-roll-smart-${roll.id}`}
                  className="nodrag size-7 rounded-full [&_svg]:size-[18px]"
                  disabled={rollFull}
                  onClick={requestSmartShots}
                >
                  <Sparkles />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {rollFull ? t('production.nodes.rollFull') : t('production.nodes.smartShots')}
              </TooltipContent>
            </Tooltip>
            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-0.5 h-5 w-px shrink-0 bg-border/80"
            />
            <Tooltip delay={150}>
              <TooltipTrigger render={<span className="inline-flex" />}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('production.nodes.generateImages')}
                  data-testid={`flow-roll-generate-images-${roll.id}`}
                  className="nodrag size-7 rounded-full [&_svg]:size-[18px]"
                  disabled={
                    !flow.imageGen?.capabilitiesReady ||
                    missingImageShots.length === 0 ||
                    batchSubmitting
                  }
                  onClick={() => void generateImages()}
                >
                  <Images />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {missingImageShots.length === 0
                  ? t('production.nodes.allHaveImages')
                  : t('production.nodes.generateImages')}
              </TooltipContent>
            </Tooltip>
          </>
        }
      >
        <RollTimeline shots={shots} budgetSec={budgetSec} testId={`flow-timeline-${roll.id}`} />
        <div
          data-testid={`flow-shot-list-${roll.id}`}
          className="flex flex-col gap-2"
        >
          {shots.map((shot, shotIndex) => (
            <ShotCard key={shot.id} shot={shot} index={shotIndex + 1} />
          ))}
        </div>
      </NodeShell>
      <FlowSourceHandle />
    </>
  )
}

function VideoVersionStrip({
  rollId,
  versions,
  selectedVideoAssetId,
  versionUrl,
  onSelect,
}: {
  rollId: string
  versions: SceneVideoVersion[]
  selectedVideoAssetId: string | undefined
  versionUrl(assetId: string): string
  onSelect(videoAssetId: string): void
}) {
  const { t } = useTranslation()
  const ordered = [...versions].reverse()
  const middle = (ordered.length - 1) / 2
  const selectedNumber = ordered.findIndex((version) => version.videoAssetId === selectedVideoAssetId) + 1

  return (
    <div
      className={cn(
        'nodrag pointer-events-none absolute inset-x-0 top-full z-30 flex justify-center pt-1 opacity-0 transition-opacity duration-150 ease-out motion-reduce:transition-none',
        'group-hover/flow:pointer-events-auto group-hover/flow:opacity-100',
        'group-focus-within/flow:pointer-events-auto group-focus-within/flow:opacity-100',
        'in-[[data-id=shoot]:focus]:pointer-events-auto in-[[data-id=shoot]:focus]:opacity-100',
      )}
      data-testid={`flow-version-strip-${rollId}`}
    >
      <div className="flex max-w-full flex-col items-center gap-1">
        <ol
          className="group/version-strip nowheel flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border/60 bg-background/40 px-1.5 py-1 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.55)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-background/80 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          aria-label={t('production.nodes.history', { count: versions.length })}
        >
          {ordered.map((version, index) => {
            const selected = version.videoAssetId === selectedVideoAssetId
            const versionNumber = index + 1
            const shift = (middle - index) * 22
            return (
              <li
                key={version.jobId}
                className={cn(
                  'flex shrink-0 translate-x-[var(--version-shift)] scale-50 opacity-0 transition-[opacity,translate,scale] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
                  'group-hover/flow:translate-x-0 group-hover/flow:scale-100 group-hover/flow:opacity-100',
                  'group-focus-within/flow:translate-x-0 group-focus-within/flow:scale-100 group-focus-within/flow:opacity-100',
                  'in-[[data-id=shoot]:focus]:translate-x-0 in-[[data-id=shoot]:focus]:scale-100 in-[[data-id=shoot]:focus]:opacity-100',
                )}
                style={{
                  '--version-shift': `${shift}px`,
                  transitionDelay: `${Math.abs(index - middle) * 12}ms`,
                } as CSSProperties}
              >
                <div className="opacity-50 transition-opacity duration-150 ease-out group-hover/version-strip:opacity-100 group-focus-within/version-strip:opacity-100">
                  <button
                    type="button"
                    aria-label={t('production.nodes.imageVersion', { index: versionNumber })}
                    aria-current={selected ? 'true' : undefined}
                    title={t('production.nodes.imageVersion', { index: versionNumber })}
                    data-testid={`flow-version-select-${version.jobId}`}
                    className={cn(
                      'relative shrink-0 overflow-hidden rounded-md border bg-neutral-900 transition-[width,height,opacity,box-shadow,border-color] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none motion-reduce:transition-none',
                      selected
                        ? 'h-7 w-10 border-foreground/80 opacity-100 shadow-[0_0_0_1px_rgba(255,255,255,0.16)]'
                        : 'h-5 w-7 border-border/70 opacity-55 hover:opacity-100',
                    )}
                    onClick={() => onSelect(version.videoAssetId)}
                  >
                    <video
                      src={`${versionUrl(version.videoAssetId)}#t=0.1`}
                      aria-hidden="true"
                      muted
                      playsInline
                      preload="metadata"
                      tabIndex={-1}
                      className="size-full object-cover"
                      onLoadedMetadata={(event) => {
                        const player = event.currentTarget
                        if (player.duration > 0.1) player.currentTime = 0.1
                      }}
                    />
                    {selected && (
                      <span className="absolute right-0.5 bottom-0.5 flex size-2.5 items-center justify-center rounded-full bg-white text-neutral-950 shadow-sm">
                        <Check className="size-1.5" weight="bold" />
                      </span>
                    )}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
        {selectedNumber > 0 && (
          <span className="rounded-full bg-background/70 px-1.5 py-0.5 text-[8px] leading-none tabular-nums text-muted-foreground backdrop-blur-md">
            V{selectedNumber} / {versions.length}
          </span>
        )}
      </div>
    </div>
  )
}

function VideoPreviewOverlay({
  videoUrl,
  open,
  onOpenChange,
  triggerRef,
}: {
  videoUrl: string
  open: boolean
  onOpenChange(open: boolean): void
  triggerRef: React.RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="video-preview-overlay"
        finalFocus={triggerRef}
        overlayClassName="bg-black/85 supports-backdrop-filter:backdrop-blur-none"
        className="flex w-fit max-w-[calc(100dvw-2rem)] items-start gap-2 bg-transparent p-0 ring-0 motion-reduce:animate-none"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogTitle className="sr-only">{t('production.nodes.videoPreviewDialog')}</DialogTitle>
        <video
          data-testid="video-preview-player"
          src={videoUrl}
          controls
          autoPlay
          playsInline
          className="max-h-[calc(100dvh-2rem)] max-w-[calc(100dvw-4.25rem)] rounded-lg bg-black object-contain shadow-2xl"
        />
        <IconTooltipButton
          size="icon-sm"
          label={t('media.imageArea.close')}
          className="bg-white/20! text-white hover:bg-white/35! hover:text-white!"
          onClick={() => onOpenChange(false)}
        >
          <X />
        </IconTooltipButton>
      </DialogContent>
    </Dialog>
  )
}

export function ShootFlowNode({ selected }: { selected?: boolean | undefined }) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const { session, entityStore, assetStore, settings, scene, characters, set, currentRoll, videoGen } = flow
  const [shooting, setShooting] = useState(false)
  const [preflight, setPreflight] = useState<{ key: string; error: string | null } | null>(null)
  const [preflightAttempt, setPreflightAttempt] = useState(0)
  const submittingRef = useRef(false)
  const [shootError, setShootError] = useState<string | null>(null)
  const [videoPreviewOpen, setVideoPreviewOpen] = useState(false)
  const [videoPlaying, setVideoPlaying] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoExpandRef = useRef<HTMLButtonElement>(null)
  const model = currentRoll
  const { roll, shots, video, prevLastFrameAssetId } = model
  const imageNodes = roll.imageNodes ?? []
  const textNodes = roll.textNodes ?? []
  const shootSettings = rollShootSettings(roll, settings)
  const shootExcluded = new Set(roll.shootExcludedNodeIds ?? [])
  const videoReferences = {
    sets: flow.references.sets.filter(
      (item) => !shootExcluded.has(`set:${item.id}`),
    ),
    characters: flow.references.characters.filter(
      (item) => !shootExcluded.has(`character:${item.id}`),
    ),
    props: flow.references.props.filter((item) => !shootExcluded.has(`prop:${item.id}`)),
  }
  const connectedImageCount = imageNodes.filter((image) =>
    roll.shootReferenceNodeIds?.includes(`image:${image.id}`),
  ).length
  const connectedTextCount = textNodes.filter((text) =>
    roll.shootReferenceNodeIds?.includes(`text:${text.id}`),
  ).length
  const connectedSet =
    set !== null && !shootExcluded.has(`set:${set.id}`) ? set : null
  const shootInputs: {
    kind: FlowInputKind | 'roll'
    label: string
    Icon: typeof ImageIcon
    current: number
    total: number
    connected: boolean
  }[] = [
    {
      kind: 'roll',
      label: t('production.nodes.storyboardInput'),
      Icon: Clapperboard,
      current: 1,
      total: 1,
      connected: true,
    },
    ...(textNodes.length > 0
      ? [
          {
            kind: 'text' as const,
            label: t('production.nodes.textInput'),
            Icon: TextT,
            current: connectedTextCount,
            total: textNodes.length,
            connected: connectedTextCount > 0,
          },
        ]
      : []),
    ...(imageNodes.length > 0
      ? [
          {
            kind: 'image' as const,
            label: t('production.nodes.imageInput'),
            Icon: ImageIcon,
            current: connectedImageCount,
            total: imageNodes.length,
            connected: connectedImageCount > 0,
          },
        ]
      : []),
    ...(flow.references.characters.length > 0
      ? [
          {
            kind: 'character' as const,
            label: t('production.nodes.characterInput'),
            Icon: Users,
            current: videoReferences.characters.length,
            total: flow.references.characters.length,
            connected: videoReferences.characters.length > 0,
          },
        ]
      : []),
    ...(flow.references.sets.length > 0
      ? [
          {
            kind: 'set' as const,
            label: t('production.nodes.setInput'),
            Icon: Park,
            current: videoReferences.sets.length,
            total: flow.references.sets.length,
            connected: videoReferences.sets.length > 0,
          },
        ]
      : []),
    ...(flow.references.props.length > 0
      ? [
          {
            kind: 'prop' as const,
            label: t('production.nodes.propInput'),
            Icon: Package,
            current: videoReferences.props.length,
            total: flow.references.props.length,
            connected: videoReferences.props.length > 0,
          },
        ]
      : []),
  ]

  const setBound = scene.setId !== null && connectedSet !== null
  const budgetSec = rollBudgetSec(roll)
  const missing = missingShootPrerequisites({
    setBound,
    characters: videoReferences.characters,
    shots,
    budgetSec,
  })
  const busy = video.activeJob !== null || shooting

  const provider =
    videoGen?.providers.find((item) => item.id === videoGen.defaultProvider) ??
    videoGen?.providers[0]
  const {
    selectedMode,
    capabilities,
    capabilitiesReady,
    effectiveAspectRatio,
    effectiveResolution,
  } = resolveShootProviderSettings(shootSettings, provider)

  const durationSec = videoDurationSec(shots, shootSettings.budgetSec)
  const storyboardAssets = shots.map((shot) => shot.imageAssetId ?? null)
  const referenceSlots = Math.min(
    capabilities?.maxReferenceImages ?? 0,
    capabilities?.maxTotalImages ?? Infinity,
    capabilities?.maxTotalReferences ?? Infinity,
    16,
  )
  const storyboardReferenceSupported = referenceSlots > 0
  const useStoryboardReference = storyboardReferenceSupported && rollUsesStoryboardReference(roll)
  const firstFrameAssetId = useStoryboardReference
    ? undefined
    : prevLastFrameAssetId ?? firstFrameShot(shots)?.imageAssetId
  const timeline = videoTimeline(shots, {
    dictionary: entityStore,
  })
  const explicitReferences = collectRollReferences({
    references: videoReferences,
    extraImages: productionImageReferences(roll, {
      nodeIds: roll.shootReferenceNodeIds ?? [],
    }).map((ref) => ({
      assetId: ref.assetId,
      label: ref.label.params ? t(ref.label.key, ref.label.params) : t(ref.label.key),
    })),
  })
  const desiredReferences = explicitReferences.ids.flatMap((assetId, index) =>
    useStoryboardReference && storyboardAssets.includes(assetId)
      ? []
      : [{ assetId, label: explicitReferences.labels[index]! }],
  )
  const referenceLimit = Math.max(
    0,
    referenceSlots - (useStoryboardReference || firstFrameAssetId ? 1 : 0),
  )
  const actualReferences = desiredReferences.slice(0, referenceLimit)
  const droppedReferences = desiredReferences.length - actualReferences.length
  const referenceMode = rollReferenceMode(roll)
  const promptText = productionShootPromptText(roll)
  const basePrompt = shootSettings.artStyle
    ? t('production.shootPrompt.withStyle', { heading: scene.headingText, duration: durationSec, style: shootSettings.artStyle })
    : t('production.shootPrompt.default', { heading: scene.headingText, duration: durationSec })
  const prompt = promptText ? `${basePrompt}\n\n${promptText}` : basePrompt
  const providerLoading = videoGen !== undefined && !videoGen.providersLoaded && !capabilitiesReady
  if (!capabilitiesReady && !providerLoading) missing.push({ key: 'production.nodes.videoUnavailable' })
  if (capabilities && (!capabilities.modes.includes('image_to_video') ||
    (!useStoryboardReference && capabilities.maxFrames === 0) ||
    effectiveResolution === undefined || effectiveAspectRatio === undefined)) {
    missing.push({ key: 'production.prereq.modelUnsupported' })
  }
  if (capabilities && shots.length > 0) {
    const [min, max] = capabilities.durationRange
    if (durationSec < min || durationSec > max) missing.push({ key: 'production.prereq.modelDuration', params: { min, max } })
  }
  const invalidShots = timeline.flatMap((entry, index) =>
    !entry.text.trim() || entry.text.length > 500 ? [index + 1] : [],
  )
  if (invalidShots.length > 0) missing.push({ key: 'production.prereq.shotText', params: { names: invalidShots } })
  if (timeline.length > 24) missing.push({ key: 'production.prereq.shotCount' })
  if (prompt.length > 2500) missing.push({ key: 'production.prereq.promptLength' })

  const brief = {
    ...assembleSceneRollBrief({
      scene,
      characters: videoReferences.characters,
      set: connectedSet,
      settings: shootSettings,
      timeline,
    }),
    references: actualReferences.map((asset) => asset.label),
  }
  const preflightBody: VideoPreflightBody = {
    ...(provider ? { provider: provider.id } : {}),
    ...(selectedMode?.model ? { model: selectedMode.model } : {}),
    ...(!selectedMode?.model && selectedMode?.id === 'pro' ? { productionLevel: 'ultra' as const } : {}),
    mode: 'image_to_video',
    prompt,
    brief,
    timeline,
    durationSec,
    ...(effectiveResolution !== undefined ? { resolution: effectiveResolution } : {}),
    ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
    ...(firstFrameAssetId ? { firstFrameAssetId } : {}),
    ...(useStoryboardReference ? { storyboardAssetIds: storyboardAssets } : {}),
    referenceImageAssetIds: actualReferences.map((asset) => asset.assetId),
  }
  const checkPreflight = videoGen?.checkPreflight
  const preflightKey = checkPreflight && missing.length === 0 && capabilitiesReady
    ? JSON.stringify(preflightBody)
    : null
  useEffect(() => {
    if (!preflightKey || !checkPreflight) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void checkPreflight(JSON.parse(preflightKey) as VideoPreflightBody).then(
        () => { if (!cancelled) setPreflight({ key: preflightKey, error: null }) },
        (error: unknown) => {
          if (!cancelled) setPreflight({ key: preflightKey, error: error instanceof Error ? error.message : String(error) })
        },
      )
    }, 150)
    return () => {
      window.clearTimeout(timer)
      cancelled = true
    }
  }, [checkPreflight, preflightAttempt, preflightKey])
  const checking = providerLoading || (preflightKey !== null && preflight?.key !== preflightKey)
  const preflightError = preflightKey !== null && preflight?.key === preflightKey ? preflight.error : null
  if (preflightError !== null) missing.push({ key: 'production.prereq.assetCheck', params: { message: preflightError } })
  const canShoot = missing.length === 0 && !checking

  const selectedVersion =
    video.versions.find((version) => version.videoAssetId === roll.videoSelectedAssetId) ??
    video.versions[0] ??
    null
  useEffect(() => {
    setVideoPlaying(false)
    setVideoPreviewOpen(false)
  }, [selectedVersion?.videoAssetId])
  const rollNameLabel = rollDisplayName(roll, model.index)
  const previewAspectRatio =
    effectiveAspectRatio === 'adaptive' ? '16:9' : (effectiveAspectRatio ?? '16:9')
  const previewSize = imageSizeForAspectRatio(previewAspectRatio)
  const shootNodeWidthRem = previewSize.width >= previewSize.height
    ? IMAGE_CARD_WIDTH_REM * previewSize.width / previewSize.height
    : IMAGE_CARD_WIDTH_REM
  const shootNodeWidth = `${Number(shootNodeWidthRem.toFixed(4))}rem`

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  const shoot = async () => {
    if (!videoGen || !canShoot || busy || submittingRef.current) return
    submittingRef.current = true
    setShootError(null)
    setShooting(true)
    try {
      const useAgent = referenceMode === 'agent' || effectiveAspectRatio === 'adaptive'
      const setReferences = collectSetReferences(connectedSet)
      // 以下 note 是 planner-note 协议串(写入 brief.note 送服务端,随任务
      // 持久化),不是 UI 文案:planner-note.ts 双语识别 zh/en 两种形态,客
      // 户端固定发 zh 形态,故不随界面语言 t() 化(i18n 批次约定:协议串不迁)。
      const capabilityNote = !storyboardReferenceSupported && desiredReferences.length > 0
        ? '当前模型不支持参考图,已继续生成'
        : undefined
      const missingSetReference =
        referenceMode === 'agent' &&
        connectedSet !== null &&
        setReferences.ids.length === 0
      const planningNote = [
        capabilityNote,
        ...(droppedReferences > 0 && !capabilityNote
          ? ['参考图超出模型上限,已按卡片顺序保留']
          : []),
        ...(missingSetReference ? ['缺少参考图:当前布景没有可用图片'] : []),
      ].filter(Boolean).join(';') || undefined
      const job = await videoGen.createJob({
        ...preflightBody,
        brief: planningNote ? { ...brief, note: planningNote } : brief,
        sceneId: scene.sceneId,
        rollId: roll.id,
        ...(shootSettings.artStyle !== undefined && shootSettings.artStyle !== ''
          ? { artStyle: shootSettings.artStyle }
          : {}),
        referenceMode,
        referenceMissingPolicy: 'skip',
        autoReferences: false,
      }, { agent: useAgent })
      const jobNoteKind = noteKind(job.request.brief?.note)
      if (capabilityNote) {
        toast.info(t('production.toast.noAppearanceRef'))
      } else if (missingSetReference || jobNoteKind === 'missing-ref' || jobNoteKind === 'stale-asset') {
        toast.info(t('production.toast.noReferences'))
      }
    } catch (error) {
      setShootError(error instanceof Error ? error.message : String(error))
    } finally {
      submittingRef.current = false
      setShooting(false)
    }
  }

  const statusButtonClass =
    'flex size-5 items-center justify-center rounded-full border border-border/40 bg-background/45 text-muted-foreground backdrop-blur-md outline-none transition-colors hover:bg-muted/55 focus-visible:ring-2 focus-visible:ring-ring/50'
  const statusBadge = busy ? (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t('production.nodes.shooting')}
            data-testid={`flow-shoot-busy-${roll.id}`}
            className={statusButtonClass}
          />
        }
      >
        <Loader2 className="size-3 animate-spin text-primary" />
      </TooltipTrigger>
      <TooltipContent>{t('production.nodes.shooting')}</TooltipContent>
    </Tooltip>
  ) : checking && missing.length === 0 ? (
    <Tooltip delay={150}>
      <TooltipTrigger render={<button type="button" className={statusButtonClass} aria-label={t('production.prereq.checking')} />}>
        <Loader2 className="size-3 animate-spin text-muted-foreground" />
      </TooltipTrigger>
      <TooltipContent>{t('production.prereq.checking')}</TooltipContent>
    </Tooltip>
  ) : selectedVersion !== null && canShoot ? (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t('production.nodes.completed')}
            data-testid={`flow-shoot-completed-${roll.id}`}
            className={statusButtonClass}
          />
        }
      >
        <Check className="size-3 text-emerald-500" />
      </TooltipTrigger>
      <TooltipContent>{t('production.nodes.completed')}</TooltipContent>
    </Tooltip>
  ) : canShoot ? (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t('production.nodes.ready')}
            data-testid={`flow-shoot-ready-${roll.id}`}
            className={statusButtonClass}
          />
        }
      >
        <span className="relative flex size-1.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/40" />
          <span className="relative size-1.5 rounded-full bg-emerald-500" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{t('production.nodes.ready')}</TooltipContent>
    </Tooltip>
  ) : (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={100}
        render={
          <button
            type="button"
            className={statusButtonClass}
            aria-label={t('production.nodes.missingAria', { count: missing.length })}
            data-testid={`flow-shoot-status-${roll.id}`}
          />
        }
      >
        <WarningCircle className="size-3.5 text-amber-400" weight="fill" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-64 p-3 text-xs">
        <div data-testid={`flow-shoot-missing-${roll.id}`}>
          <ul className="flex flex-col gap-1.5">
            {missing.map((item, index) => {
              const names = item.params?.names
              const params = Array.isArray(names)
                ? {
                    ...item.params,
                    names: names.join(t('production.prereq.nameJoiner')),
                  }
                : item.params
              return (
                <li key={index} className="flex items-start gap-2 text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1.5 size-1.5 shrink-0 rounded-full',
                      MISSING_PREREQ_DOT_CLASS[item.key] ?? 'bg-muted-foreground/60',
                    )}
                  />
                  <span>{params ? t(item.key, params) : t(item.key)}</span>
                </li>
              )
            })}
          </ul>
          {preflightError !== null && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="mt-2"
              onClick={() => {
                setPreflight(null)
                setPreflightAttempt((attempt) => attempt + 1)
              }}
            >
              {t('production.prereq.recheck')}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )

  const shootActionLabel = busy
    ? t('production.nodes.shooting')
    : video.versions.length > 0
      ? t('production.nodes.reshoot')
      : t('production.nodes.startShoot')

  const openVideoPreview = () => {
    const player = videoRef.current
    if (player && !player.paused) player.pause()
    setVideoPreviewOpen(true)
  }

  const toolbarActions = (
    <>
      <ShootModeControl
        rollId={roll.id}
        settings={shootSettings}
        provider={provider}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={patchRoll}
      />
      <ShootAspectRatioControl
        rollId={roll.id}
        settings={shootSettings}
        provider={provider}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={patchRoll}
      />
      <ShootResolutionControl
        rollId={roll.id}
        settings={shootSettings}
        provider={provider}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={patchRoll}
      />
      <span
        aria-label={t('production.nodes.totalDuration')}
        title={t('production.nodes.totalDuration')}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2 text-[13px] tabular-nums text-muted-foreground"
      >
        <Clock className="size-3.5" />
        <span className="inline-block w-9 shrink-0 text-center tabular-nums">{durationSec}s</span>
      </span>
      <span
        role="separator"
        aria-orientation="vertical"
        className="h-5 w-px shrink-0 bg-border/80"
      />
      <Popover>
        <Tooltip delay={150}>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('production.shootSettings.styleHeading')}
                    data-testid={`flow-shoot-style-${roll.id}`}
                    className="size-7 rounded-full [&_svg]:size-[18px]"
                  >
                    <Palette />
                  </Button>
                }
              />
            }
          />
          <TooltipContent>{t('production.shootSettings.styleHeading')}</TooltipContent>
        </Tooltip>
        <PopoverContent
          side="top"
          align="center"
          sideOffset={8}
          className="nowheel flex max-h-(--available-height) w-[48rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl p-0 shadow-lg"
        >
          <ShootStyleGrid
            heading={<PopoverTitle>{t('production.shootSettings.styleHeading')}</PopoverTitle>}
            rollId={roll.id}
            settings={shootSettings}
            onChange={patchRoll}
          />
        </PopoverContent>
      </Popover>
      {selectedVersion !== null && (
        <IconTooltipButton
          ref={videoExpandRef}
          label={t('production.nodes.previewVideo')}
          size="icon-sm"
          aria-haspopup="dialog"
          data-testid={`flow-video-expand-${roll.id}`}
          className="size-7 rounded-full [&_svg]:size-[18px]"
          onClick={(event) => {
            event.stopPropagation()
            openVideoPreview()
          }}
        >
          <Expand />
        </IconTooltipButton>
      )}
    </>
  )

  return (
    <>
      <Handle type="target" position={Position.Left} className="opacity-0" />
      <NodeShell
        title={t('production.nodes.shootTitle')}
        tone="shoot"
        testId={`flow-shoot-node-${roll.id}`}
        selected={selected}
        agentReference={{
          type: 'production-node',
          nodeType: 'shoot',
          entityId: roll.id,
          episodeId: scene.episodeId,
          sceneId: scene.sceneId,
          rollId: roll.id,
        }}
        titleMeta={`${t(rollNameLabel.key, rollNameLabel.params)} · ${rollTotalSec(shots)}s / ${budgetSec}s`}
        titleAccessory={statusBadge}
        toolbarActions={toolbarActions}
        toolbarPersistent
        style={{ width: shootNodeWidth }}
        contentClassName="gap-0 p-0"
        floatingBelow={
          video.versions.length > 0 ? (
            <VideoVersionStrip
              rollId={roll.id}
              versions={video.versions}
              selectedVideoAssetId={selectedVersion?.videoAssetId}
              versionUrl={(assetId) => assetStore.url(assetId)}
              onSelect={(videoAssetId) => patchRoll({ videoSelectedAssetId: videoAssetId })}
            />
          ) : undefined
        }
      >
        <div className={cn(nodeInputPortRail, 'gap-3')}>
          {shootInputs.map((input, index) => (
            <NodeInputPort
              key={input.kind}
              testIdPrefix="shoot"
              nodeId="shoot"
              kind={input.kind}
              label={input.label}
              Icon={input.Icon}
              current={input.current}
              total={input.total}
              connected={input.connected}
              revealed={flow.nearNodeId === 'shoot' || flow.connecting}
              rowIndex={index}
              rowCount={shootInputs.length}
            />
          ))}
        </div>
        <div
          data-testid={`flow-shoot-preview-${roll.id}`}
          data-aspect-ratio={previewAspectRatio}
          className="group/preview relative isolate w-full overflow-hidden rounded-[calc(1.5rem-1px)] bg-neutral-950"
          style={{
            aspectRatio: `${previewSize.width} / ${previewSize.height}`,
          }}
        >
            {selectedVersion !== null && (
              <div
                className="absolute inset-0"
                onDoubleClickCapture={(event) => {
                  event.stopPropagation()
                  openVideoPreview()
                }}
              >
                <video
                  key={selectedVersion.videoAssetId}
                  ref={videoRef}
                  data-testid={`flow-video-${roll.id}`}
                  preload="metadata"
                  playsInline
                  src={assetStore.url(selectedVersion.videoAssetId)}
                  aria-label={t('production.nodes.playVideo')}
                  className="absolute inset-0 size-full cursor-pointer object-contain"
                  onClick={(event) => {
                    if (event.detail > 1) return
                    const player = event.currentTarget
                    if (player.paused) void player.play().catch(() => {})
                    else player.pause()
                  }}
                  onPlay={() => setVideoPlaying(true)}
                  onPause={() => setVideoPlaying(false)}
                  onEnded={() => setVideoPlaying(false)}
                />
                {!videoPlaying && (
                  <NodeMediaAction
                    label={t('production.nodes.playVideo')}
                    testId={`flow-video-play-${roll.id}`}
                    onClick={() => void videoRef.current?.play().catch(() => {})}
                  >
                    <PlayIcon weight="fill" className="size-5 translate-x-0.5" />
                  </NodeMediaAction>
                )}
              </div>
            )}
            {selectedVersion === null && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/35 to-transparent pr-14 pb-2.5 pl-3 pt-10">
                <p className="line-clamp-2 text-[11px] leading-4 text-white/80">
                  {scene.headingText}
                </p>
                <p className="mt-1 text-[10px] text-white/55">
                  {durationSec}s · {t(rollNameLabel.key, rollNameLabel.params)}
                </p>
              </div>
            )}
            <div
              className={cn(
                'nodrag absolute right-2 bottom-2 z-30 transition-[opacity,transform] duration-150 ease-out',
                busy
                  ? 'pointer-events-auto translate-y-0 opacity-100'
                  : 'pointer-events-none translate-y-1 opacity-0 group-hover/flow:pointer-events-auto group-hover/flow:translate-y-0 group-hover/flow:opacity-100 group-focus-within/flow:pointer-events-auto group-focus-within/flow:translate-y-0 group-focus-within/flow:opacity-100',
              )}
            >
              <Tooltip delay={150}>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <GenerateNodeButton
                    label={shootActionLabel}
                    busy={busy}
                    disabled={busy || !canShoot || !capabilitiesReady}
                    glass={selectedVersion !== null}
                    testId={`flow-shoot-${roll.id}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      void shoot()
                    }}
                  />
                </TooltipTrigger>
                <TooltipContent>
                  {checking ? t('production.prereq.checking') : !capabilitiesReady ? t('production.nodes.videoUnavailable') : shootActionLabel}
                </TooltipContent>
              </Tooltip>
            </div>
        </div>
        {shootError !== null && (
          <p
            data-testid={`flow-shoot-error-${roll.id}`}
            className="mx-3 mt-2 rounded-lg border border-destructive/25 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
          >
            {shootError}
          </p>
        )}
        {droppedReferences > 0 && (
          <p className="mx-3 mt-2 text-xs text-muted-foreground">
            {t(
              useStoryboardReference
                ? 'production.prereq.referenceOverflow'
                : 'production.prereq.referenceOverflowFirstFrame',
              { count: droppedReferences },
            )}
          </p>
        )}
        {video.failedJob && !video.activeJob && (
          <div className="mx-3 mt-2">
            <InlineGenError
              title={t('production.nodes.shootFailed')}
              message={video.failedJob.error?.message ?? t('production.nodes.shootFailed')}
              {...(canShoot ? { onRetry: () => void shoot() } : {})}
            />
          </div>
        )}
      </NodeShell>
      {selectedVersion !== null && (
        <VideoPreviewOverlay
          videoUrl={assetStore.url(selectedVersion.videoAssetId)}
          open={videoPreviewOpen}
          onOpenChange={setVideoPreviewOpen}
          triggerRef={videoExpandRef}
        />
      )}
    </>
  )
}
