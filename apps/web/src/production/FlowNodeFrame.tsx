import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { NodeToolbar, Position, useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import {
  ArrowUp,
  FilmSlate as Clapperboard,
  ChatText as MessageSquare,
  Trash as Trash2,
  VideoCamera,
} from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useProductionFlow } from './flow-context.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import type { AgentNodeReference } from '../agent/prompt-request.js'

export function FlowNodeFrame({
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

export function NodeShell({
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

/** Fallback width in character cells; modern browsers also use field-sizing. */
export function titleTextUnits(value: string): number {
  let units = 0
  for (const char of value) {
    units += (char.codePointAt(0) ?? 0) > 0x2e80 ? 2 : 1
  }
  return Math.max(4, units + 1)
}
