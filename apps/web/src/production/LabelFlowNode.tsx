import { useEffect, useRef, useState } from 'react'
import { NodeToolbar, Position } from '@xyflow/react'
import { PencilSimple, Trash } from '@phosphor-icons/react'
import type { ProductionLabelNodeId } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { destructiveActionClassName } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useProductionFlow } from './flow-context.js'
import { patchProductionLabelNode } from './label-nodes.js'

export function LabelFlowNode({
  data,
  selected,
}: {
  data: { nodeId: ProductionLabelNodeId }
  selected?: boolean | undefined
}) {
  const { t } = useTranslation()
  const { session, currentRoll, removeNode } = useProductionFlow()
  const label = currentRoll.roll.labelNodes?.find((item) => item.id === data.nodeId)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(label?.text ?? '')
  const draftDirty = useRef(false)
  const cancelRef = useRef(false)
  const labelIdRef = useRef(data.nodeId)
  const autoEditRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (labelIdRef.current !== data.nodeId) {
      labelIdRef.current = data.nodeId
      draftDirty.current = false
      autoEditRef.current = false
      setEditing(false)
    }
    if (!draftDirty.current) setDraft(label?.text ?? '')
  }, [data.nodeId, label?.text])

  useEffect(() => {
    if (autoEditRef.current || !selected || label === undefined || label.text !== '') return
    autoEditRef.current = true
    setEditing(true)
  }, [label, selected])

  useEffect(() => {
    if (!editing) return
    const element = textareaRef.current
    if (!element) return
    const timer = window.setTimeout(() => {
      const current = textareaRef.current
      if (!current) return
      current.focus()
      current.setSelectionRange(current.value.length, current.value.length)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [editing])

  if (!label) return null

  const startEditing = () => {
    cancelRef.current = false
    draftDirty.current = false
    setDraft(label.text)
    setEditing(true)
  }

  const commit = () => {
    if (cancelRef.current) {
      cancelRef.current = false
      return
    }
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) {
      setEditing(false)
      return
    }
    const current = latest.labelNodes?.find((item) => item.id === data.nodeId)
    if (!current) {
      setEditing(false)
      return
    }
    if (current.text !== draft) {
      const next = patchProductionLabelNode(latest, data.nodeId, { text: draft })
      if (next) session.upsertProductionRoll(next)
    }
    draftDirty.current = false
    setEditing(false)
  }

  const cancel = () => {
    cancelRef.current = true
    draftDirty.current = false
    setDraft(label.text)
    setEditing(false)
  }

  return (
    <div
      data-testid={`flow-label-node-${label.id}`}
      className={cn(
        'group/label relative max-w-80 min-w-24 rounded-xl px-2 py-1 text-base leading-6 text-foreground transition-colors duration-150',
        selected
          ? 'bg-background/65 ring-1 ring-[var(--outline-active)]'
          : 'hover:bg-background/45',
      )}
    >
      <NodeToolbar
        isVisible={selected ?? false}
        position={Position.Top}
        offset={8}
        className="nodrag flex h-8 items-center gap-0.5 rounded-full border border-border/60 bg-background/75 p-0.5 shadow-lg backdrop-blur-2xl"
      >
        <IconTooltipButton
          label={t('production.canvas.editLabel')}
          data-testid={`label-edit-${label.id}`}
          className="size-7 rounded-full [&_svg]:size-4"
          onClick={(event) => {
            event.stopPropagation()
            startEditing()
          }}
        >
          <PencilSimple />
        </IconTooltipButton>
        <IconTooltipButton
          label={t('production.canvas.deleteLabel')}
          data-testid={`label-delete-${label.id}`}
          className={`size-7 rounded-full [&_svg]:size-4 ${destructiveActionClassName}`}
          onClick={(event) => {
            event.stopPropagation()
            removeNode(`label:${label.id}`)
          }}
        >
          <Trash />
        </IconTooltipButton>
      </NodeToolbar>
      {editing ? (
        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          aria-label={t('production.nodes.labelText')}
          placeholder={t('production.nodes.labelPlaceholder')}
          data-testid={`label-input-${label.id}`}
          className="nodrag nopan nowheel block min-h-6 w-72 max-w-[min(24rem,70vw)] resize-none overflow-hidden border-0 bg-transparent p-0 text-base leading-6 text-foreground shadow-none outline-none [field-sizing:content] placeholder:text-muted-foreground/60 focus-visible:ring-0"
          onChange={(event) => {
            draftDirty.current = true
            setDraft(event.target.value)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              event.preventDefault()
              cancel()
              return
            }
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              commit()
            }
          }}
        />
      ) : (
        <button
          type="button"
          data-testid={`label-text-${label.id}`}
          aria-label={`${t('production.nodes.labelNode')}: ${label.text || t('production.nodes.labelPlaceholder')}`}
          className="block max-w-80 whitespace-pre-wrap break-words text-left text-base leading-6 text-foreground/90 outline-none"
          onDoubleClick={(event) => {
            event.stopPropagation()
            startEditing()
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'F2') return
            event.preventDefault()
            event.stopPropagation()
            startEditing()
          }}
        >
          {label.text || (
            <span className="text-muted-foreground/60">
              {t('production.nodes.labelPlaceholder')}
            </span>
          )}
        </button>
      )}
    </div>
  )
}
