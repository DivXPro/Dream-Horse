import { useEffect, useRef, useState } from 'react'
import { NodeResizer, NodeToolbar, Position } from '@xyflow/react'
import { PencilSimple, Trash } from '@phosphor-icons/react'
import type { ProductionFieldNodeId } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import { useTranslation } from '@/i18n'
import { destructiveActionClassName } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Input } from '@/components/ui/input'
import { productionFieldMinSize } from './card-placement.js'
import {
  fieldFlowNodeId,
  patchProductionFieldNode,
  productionFieldColors,
  productionFieldColorSwatches,
  productionFieldDisplayName,
} from './field-nodes.js'
import { useProductionFlow } from './flow-context.js'
import { titleTextUnits } from './FlowNodeFrame.js'

export function FieldFlowNode({
  data,
  selected,
}: {
  data: { fieldId: ProductionFieldNodeId }
  selected?: boolean | undefined
}) {
  const { t } = useTranslation()
  const { session, currentRoll, removeNode } = useProductionFlow()
  const field = currentRoll.roll.fieldNodes?.find((item) => item.id === data.fieldId)
  const defaultName = t('production.canvas.fieldDefaultName')
  const displayName = field ? productionFieldDisplayName(field, defaultName) : defaultName
  const [nameDraft, setNameDraft] = useState(displayName)
  const [editingName, setEditingName] = useState(false)
  const nameDirty = useRef(false)
  const cancelNameRef = useRef(false)
  const fieldIdRef = useRef(data.fieldId)

  useEffect(() => {
    if (fieldIdRef.current !== data.fieldId) {
      fieldIdRef.current = data.fieldId
      nameDirty.current = false
      setEditingName(false)
    }
    if (!nameDirty.current) setNameDraft(displayName)
  }, [data.fieldId, displayName])

  if (!field) return null

  const patchField = (patch: Parameters<typeof patchProductionFieldNode>[2]) => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return
    const next = patchProductionFieldNode(latest, data.fieldId, patch)
    if (next) session.upsertProductionRoll(next)
  }

  const commitName = () => {
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return
    const current = latest.fieldNodes?.find((item) => item.id === data.fieldId)
    const name = nameDraft.trim()
    if ((current?.name ?? '') === name) {
      nameDirty.current = false
      setNameDraft(name || defaultName)
      setEditingName(false)
      return
    }
    patchField({ name })
    nameDirty.current = false
    setEditingName(false)
  }

  const cancelNameEditing = () => {
    cancelNameRef.current = true
    nameDirty.current = false
    setNameDraft(field.name?.trim() || defaultName)
    setEditingName(false)
  }

  const startNameEditing = () => {
    cancelNameRef.current = false
    nameDirty.current = false
    setNameDraft(displayName)
    setEditingName(true)
  }

  const color = field.color ?? 'neutral'

  return (
    <div
      data-testid={`flow-field-node-${field.id}`}
      data-field-color={color}
      className="dl-flow-field group/field relative h-full w-full"
    >
      <NodeResizer
        isVisible={selected ?? false}
        minWidth={productionFieldMinSize.width}
        minHeight={productionFieldMinSize.height}
        color="var(--field-color)"
        lineClassName="hidden"
        onResizeEnd={(_event, params) => {
          const latest = session.getProductionRoll(currentRoll.roll.id)
          if (!latest) return
          const next = patchProductionFieldNode(latest, data.fieldId, {
            width: params.width,
            height: params.height,
          })
          if (!next) return
          session.upsertProductionRoll({
            ...next,
            nodePositions: {
              ...(next.nodePositions ?? {}),
              [fieldFlowNodeId(data.fieldId)]: { x: params.x, y: params.y },
            },
          })
        }}
      />
      <div className="dl-flow-field-surface pointer-events-none absolute inset-0 rounded-3xl" />
      <div className="absolute bottom-full left-0 z-20 mb-2 max-w-56">
        <div className="dl-flow-field-title flex max-w-56 items-center overflow-hidden rounded-lg px-2 py-1 text-xs leading-4 font-medium text-foreground">
          {editingName ? (
            <Input
              autoFocus
              aria-label={t('production.nodes.fieldName')}
              size={titleTextUnits(nameDraft)}
              value={nameDraft}
              {...NO_SUGGESTIONS}
              data-testid={`field-name-input-${field.id}`}
              className="nodrag -mx-1 h-5 w-auto min-w-0 max-w-48 rounded-md border border-border/80 bg-muted/70! px-1 py-0 text-xs leading-4 font-medium text-foreground shadow-none [field-sizing:content] focus-visible:ring-0 md:text-xs"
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
              aria-label={`${t('production.nodes.fieldName')}: ${displayName}`}
              data-testid={`field-name-trigger-${field.id}`}
              className="max-w-48 cursor-grab truncate text-left text-xs leading-4 font-medium text-foreground outline-none active:cursor-grabbing"
              onDoubleClick={(event) => {
                event.stopPropagation()
                startNameEditing()
              }}
            >
              {displayName}
            </button>
          )}
        </div>
      </div>
      <NodeToolbar
        isVisible={selected ?? false}
        position={Position.Top}
        offset={44}
        className="nodrag flex h-9 items-center gap-1 rounded-full border border-border/60 bg-background/80 p-1 text-sm text-popover-foreground shadow-[0_8px_24px_-12px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div
          role="group"
          aria-label={t('production.canvas.fieldColor')}
          className="flex items-center gap-1 px-1"
        >
          {productionFieldColors.map((value) => (
            <button
              key={value}
              type="button"
              aria-label={t(`production.canvas.fieldColors.${value}`)}
              aria-pressed={color === value}
              title={t(`production.canvas.fieldColors.${value}`)}
              data-testid={`field-color-${field.id}-${value}`}
              className={cn(
                'size-4 rounded-full border border-black/10 transition-transform duration-150 hover:scale-110',
                color === value && 'ring-2 ring-[var(--outline-active)] ring-offset-1 ring-offset-background',
              )}
              style={{ backgroundColor: productionFieldColorSwatches[value] }}
              onClick={(event) => {
                event.stopPropagation()
                patchField({ color: value })
              }}
            />
          ))}
        </div>
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border" />
        <IconTooltipButton
          label={t('production.nodes.fieldName')}
          data-testid={`field-rename-${field.id}`}
          className="size-7 rounded-full [&_svg]:size-[17px]"
          onClick={(event) => {
            event.stopPropagation()
            startNameEditing()
          }}
        >
          <PencilSimple />
        </IconTooltipButton>
        <IconTooltipButton
          label={t('production.canvas.removeField')}
          data-testid={`field-remove-${field.id}`}
          className={`size-7 rounded-full [&_svg]:size-[17px] ${destructiveActionClassName}`}
          onClick={(event) => {
            event.stopPropagation()
            removeNode(fieldFlowNodeId(field.id))
          }}
        >
          <Trash />
        </IconTooltipButton>
      </NodeToolbar>
    </div>
  )
}
