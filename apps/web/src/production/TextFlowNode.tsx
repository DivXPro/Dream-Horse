import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  Image as ImageIcon,
  Plus,
  ArrowsOut as Expand,
  TextT,
  X,
} from '@phosphor-icons/react'
import type { AssetStore, EntityStore, ProductionImageNode, ProductionTextNode, ProductionTextNodeId } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { imageNodeDisplayName, resolveNodeReferences } from './node-references.js'
import { patchProductionTextNode, setProductionTextReferenceNode } from './text-nodes.js'
import { useProductionFlow } from './flow-context.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import type { AgentNodeReference } from '../agent/prompt-request.js'
import { FlowNodeFrame, titleTextUnits } from './FlowNodeFrame.js'
import { FlowSourceHandle, ReferenceInputPorts, referenceInputTypes } from './NodePorts.js'
import { ImageReferenceChip, SimpleReferenceChip } from './NodeReferenceChip.js'
import { TextMarkdownEditor } from './TextMarkdownEditor.js'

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
  const { session, assetStore, entityStore, scene, currentRoll, removeNode } = flow
  const getNode = () => session.getProductionRoll(currentRoll.roll.id)?.textNodes?.find((node) => node.id === data.nodeId)
  return <TextCard nodeId={data.nodeId} selected={selected} assetStore={assetStore} entityStore={entityStore}
    texts={currentRoll.roll.textNodes} images={currentRoll.roll.imageNodes} getNode={getNode}
    onRemove={() => removeNode(`text:${data.nodeId}`)}
    onPatch={(patch) => {
      const latest = session.getProductionRoll(currentRoll.roll.id)
      if (!latest) return
      const next = patchProductionTextNode(latest, data.nodeId, patch)
      if (next) session.upsertProductionRoll(next)
    }}
    onToggleReference={(sourceId, connected) => {
      const latest = session.getProductionRoll(currentRoll.roll.id)
      if (!latest) return
      const next = setProductionTextReferenceNode(latest, data.nodeId, sourceId, connected)
      if (next && next !== latest) session.upsertProductionRoll(next)
    }}
    agentReference={{
      type: 'production-node', nodeType: 'text', label: t('production.nodes.textNode'), entityId: data.nodeId,
      episodeId: currentRoll.roll.episodeId, sceneId: scene.sceneId, rollId: currentRoll.roll.id,
    }} />
}

export function TextCard({
  nodeId, selected, assetStore, entityStore, texts, images, getNode, onPatch, onDraftChange, onToggleReference, onRemove, agentReference,
}: {
  nodeId: ProductionTextNodeId
  selected?: boolean | undefined
  assetStore: AssetStore
  entityStore: EntityStore
  texts: readonly ProductionTextNode[] | undefined
  images: readonly ProductionImageNode[] | undefined
  getNode(): ProductionTextNode | undefined
  onPatch(patch: Parameters<typeof patchProductionTextNode>[2]): void
  onDraftChange?(text: string): void
  onToggleReference(sourceId: string, connected: boolean): void
  onRemove(): void
  agentReference?: AgentNodeReference
}) {
  const { t } = useTranslation()
  const textNodes = useMemo(
    () => [...(texts ?? [])].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    [texts],
  )
  const imageNodes = useMemo(
    () => [...(images ?? [])].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    [images],
  )
  const node = textNodes.find((item) => item.id === nodeId)
  const nodeIndex = textNodes.findIndex((item) => item.id === nodeId)
  const defaultName = t('production.textDefaultName', { index: Math.max(0, nodeIndex) + 1 })
  const [nameDraft, setNameDraft] = useState(node?.name || defaultName)
  const [editingName, setEditingName] = useState(false)
  const nameDirty = useRef(false)
  const cancelNameRef = useRef(false)
  const nameNodeId = useRef(nodeId)
  const [draft, setDraft] = useState(node?.text ?? '')
  const draftDirty = useRef(false)
  const draftNodeId = useRef(nodeId)
  const [referencePickerOpen, setReferencePickerOpen] = useState(false)
  const [expandedEditorOpen, setExpandedEditorOpen] = useState(false)
  const expandTextRef = useRef<HTMLButtonElement>(null)
  const expandedTextRef = useRef<HTMLTextAreaElement>(null)
  const expandedMarkdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (nameNodeId.current !== nodeId) {
      nameNodeId.current = nodeId
      nameDirty.current = false
      setEditingName(false)
    }
    if (!nameDirty.current) setNameDraft(node?.name || defaultName)
  }, [nodeId, defaultName, node?.name])

  useEffect(() => {
    if (draftNodeId.current !== nodeId) {
      draftNodeId.current = nodeId
      draftDirty.current = false
    }
    if (!draftDirty.current) setDraft(node?.text ?? '')
  }, [nodeId, node?.text])

  useEffect(() => {
    setReferencePickerOpen(false)
    setExpandedEditorOpen(false)
  }, [nodeId])

  if (!node) return null

  const format = node.format ?? 'plain'
  const sourceIds = node.referenceNodeIds ?? []
  const commitName = () => {
    const current = getNode()
    if (!current) return
    const name = nameDraft.trim()
    if ((current.name ?? '') === name) {
      nameDirty.current = false
      setNameDraft(name || defaultName)
      return
    }
    onPatch({ name })
    nameDirty.current = false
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
    onDraftChange?.(text)
  }
  const commitText = () => {
    const current = getNode()
    if (!current) return
    if (current.text !== draft) onPatch({ text: draft })
    draftDirty.current = false
  }
  const toggleReference = (sourceId: string) => onToggleReference(sourceId, !sourceIds.includes(sourceId))
  const connectedReferences = resolveNodeReferences(sourceIds, imageNodes, textNodes, entityStore, t)
    .map((source) => ({
      sourceId: source.sourceId,
      name: source.name,
      typeLabel: t(referenceInputTypes[source.kind].labelKey),
      Icon: referenceInputTypes[source.kind].Icon,
      imageUrl: source.primaryAssetId ? assetStore.url(source.primaryAssetId) : null,
    }))
  const pickerSources = [
    ...imageNodes.map((source) => ({
      sourceId: `image:${source.id}`,
      name: imageNodeDisplayName(imageNodes, source, t),
      typeLabel: t('production.nodes.imageInput'),
      Icon: ImageIcon,
      imageUrl: source.imageAssetId ? assetStore.url(source.imageAssetId) : null,
    })),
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
  const sendToAgent = () => {
    const text = draft.trim()
    if (!text || !agentReference) return
    requestAgentPrompt({ text, references: [agentReference] })
  }

  return (
    <FlowNodeFrame
      testId={`flow-text-node-${node.id}`}
      selected={selected}
      onRemove={onRemove}
      {...(!agentReference && { removeLabel: t('common.delete') })}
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
      <ReferenceInputPorts
        nodeType="text"
        nodeId={node.id}
        sourceIds={sourceIds}
        textCount={Math.max(0, textNodes.length - 1)}
        imageCount={imageNodes.length}
        kinds={agentReference ? undefined : ['text', 'image']}
      />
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
        {format === 'markdown' ? (
          <TextMarkdownEditor
            value={draft}
            onChange={updateDraft}
            onBlur={commitText}
            className="nodrag nopan nowheel h-48 flex-1 overflow-auto px-3 pt-3 pb-2"
          />
        ) : (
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
        )}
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
              <Plus aria-hidden />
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
                onClick={() => onPatch({ format: value })}
              >
                {value === 'plain' ? 'TXT' : 'MD'}
              </Button>
            ))}
          </div>
          <span className="px-1 text-[10px] tabular-nums text-muted-foreground/70">
            {draft.length}
          </span>
          {agentReference && <Button
            type="button"
            size="icon-sm"
            aria-label={t('production.nodes.sendToAgent')}
            title={t('production.nodes.sendToAgent')}
            disabled={!draft.trim()}
            className="size-8 rounded-full bg-primary! text-primary-foreground! hover:bg-primary/85!"
            onClick={sendToAgent}
          >
            <ArrowUp weight="bold" />
          </Button>}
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
          initialFocus={() => expandedTextRef.current ??
            expandedMarkdownRef.current?.querySelector<HTMLElement>('[contenteditable="true"]')}
          finalFocus={(closeType) => closeType === 'keyboard' ? expandTextRef.current : false}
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
          {format === 'markdown' ? (
            <TextMarkdownEditor
              ref={expandedMarkdownRef}
              value={draft}
              onChange={updateDraft}
              className="min-h-0 flex-1 overflow-auto px-4 py-3"
            />
          ) : (
            <Textarea
              ref={expandedTextRef}
              value={draft}
              aria-label={t('production.nodes.textContent')}
              placeholder={t('production.nodes.textPlaceholder')}
              className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent! px-4 py-3 text-sm leading-6 shadow-none focus-visible:ring-0"
              onChange={(event) => updateDraft(event.target.value)}
            />
          )}
        </DialogContent>
      </Dialog>
    </FlowNodeFrame>
  )
}
