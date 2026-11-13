import { useEffect, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { Handle, Position } from '@xyflow/react'
import { Warning as AlertTriangle, ArrowUp, At as AtSign, Check, CaretRight as ChevronRight, FilmSlate as Clapperboard, Clock, Image as ImageIcon, CircleNotch as Loader2, ChatText as MessageSquare, Palette, Plus, ArrowsClockwise as RefreshCw, SlidersHorizontal as Settings2, Sparkle as Sparkles, Trash as Trash2, UploadSimple as Upload } from '@phosphor-icons/react'
import { createId, resolveInlineMentionText, ROLL_BUDGET_OPTIONS } from '@dreamloom/script-core'
import type { InlineMention, ProductionImageNodeId, ProductionShot, Shot } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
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
import { IconSwap } from '@/components/ui/icon-swap'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { ImageArea } from '../components/ImageArea.js'
import { EntityCardById } from '../components/EntityMentionCard.js'
import { GenErrorAlert } from '../components/GenErrorAlert.js'
import { ShotDescriptionEditor } from '../components/ShotDescriptionEditor.js'
import { collectLocationReferences, collectRollReferences } from '../imagegen/references.js'
import { imageSizeForAspectRatio, rollReferenceMode, rollShootSettings } from './reference-config.js'
import { patchProductionImageNode, productionImageReferences } from './image-nodes.js'
import { noteKind } from './planner-note.js'
import {
  ShootGenerationSettings,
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
  videoDurationSec,
  videoTimeline,
} from './flow-model.js'
import { RollTimeline, segmentColor } from './roll-timeline.js'
import { useProductionFlow, type ProductionFlowContextValue } from './flow-context.js'
import { assembleSceneRollBrief } from '../videogen/brief.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import type { AgentNodeReference } from '../agent/prompt-request.js'

/** 行内失败 Alert + 重试(与卡片/分镜卡统一的错误提示)。 */
function InlineGenError({ title, message, onRetry }: { title: string; message: string; onRetry(): void }) {
  return <GenErrorAlert title={title} message={message} onRetry={onRetry} />
}

function FlowNodeFrame({
  testId,
  className,
  children,
  selected = false,
  agentReference,
  onRemove,
}: {
  testId: string
  className?: string
  children: React.ReactNode
  selected?: boolean | undefined
  agentReference: AgentNodeReference
  onRemove?: () => void
}) {
  const [hovered, setHovered] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const { t } = useTranslation()

  const sendToAgent = () => {
    const message = draft.trim()
    if (!message) return
    requestAgentPrompt({ text: message, references: [agentReference] })
    setDraft('')
    setChatOpen(false)
  }

  return (
    <div
      data-testid={testId}
      className={cn('relative', className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {(hovered || selected) && (
        <div className="absolute bottom-full right-0 z-50 pb-2">
          <div
            role="toolbar"
            aria-label={t('production.nodes.nodeToolbar')}
            data-testid={`${testId}-toolbar`}
            className="nodrag animate-in fade-in zoom-in-95 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg duration-150"
            onMouseDown={(event) => event.stopPropagation()}
            onBlur={(event) => {
              const nextTarget = event.relatedTarget
              if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
              setChatOpen(false)
            }}
          >
            {chatOpen && (
              <form
                className="animate-in fade-in slide-in-from-right-2 flex items-center gap-1 duration-200"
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
                  className="h-7 w-52 bg-background/70 text-xs focus-visible:border-input focus-visible:ring-0"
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
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('production.nodes.discuss')}
              aria-expanded={chatOpen}
              title={t('production.nodes.discuss')}
              onClick={(event) => {
                event.stopPropagation()
                setChatOpen((open) => !open)
              }}
            >
              <MessageSquare />
            </Button>
            {onRemove && (
              <>
                <span
                  role="separator"
                  aria-orientation="vertical"
                  className="mx-0.5 h-4 w-px shrink-0 bg-border"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('production.nodes.removeFromRoll')}
                  title={t('production.nodes.removeFromRoll')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onRemove()
                  }}
                >
                  <Trash2 />
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {children}
    </div>
  )
}

function NodeShell({
  title,
  tone,
  children,
  testId,
  header,
  selected,
  agentReference,
}: {
  title: string
  tone: 'roll' | 'location' | 'character' | 'shoot'
  children: React.ReactNode
  testId: string
  header?: React.ReactNode
  selected?: boolean | undefined
  agentReference: AgentNodeReference
}) {
  return (
    <FlowNodeFrame
      testId={testId}
      selected={selected}
      agentReference={agentReference}
      className={cn(
        'dl-flow-card w-72',
        tone === 'roll' && 'w-[47.5rem]',
        tone === 'shoot' && 'w-96',
      )}
    >
      <div className="border-b border-border/60 px-3 py-2">
        {header ?? (
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">{title}</span>
        )}
      </div>
      <div className="flex flex-col gap-2 px-3 py-2.5">{children}</div>
    </FlowNodeFrame>
  )
}

const nodeChrome =
  'rounded-lg border border-border/60 bg-background/60 px-2.5 py-2 text-xs'

/** User-owned reference image: upload or standalone text-to-image, never implicit image-to-image. */
export function ImageFlowNode({
  data,
  selected,
}: {
  data: { nodeId: ProductionImageNodeId }
  selected?: boolean | undefined
}) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const { session, assetStore, settings, currentRoll, imageGen, scene, removeNode } = flow
  const node = currentRoll.roll.imageNodes?.find((item) => item.id === data.nodeId)
  const nodeIndex = [...(currentRoll.roll.imageNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .findIndex((item) => item.id === data.nodeId)
  const defaultName = t('production.imageDefaultName', { index: Math.max(0, nodeIndex) + 1 })
  const [nameDraft, setNameDraft] = useState(node?.name || defaultName)
  const nameDirty = useRef(false)
  const nameNodeId = useRef(data.nodeId)
  const [draft, setDraft] = useState(node?.prompt ?? '')
  const draftDirty = useRef(false)
  const draftNodeId = useRef(data.nodeId)
  const [uploading, setUploading] = useState(false)
  const uploadInput = useRef<HTMLInputElement>(null)
  const imageState = imageGen?.stateForRef(data.nodeId)
  const busy = uploading || imageState?.activeJob != null

  useEffect(() => {
    if (nameNodeId.current !== data.nodeId) {
      nameNodeId.current = data.nodeId
      nameDirty.current = false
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

  if (!node) return null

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

  const generate = async () => {
    const prompt = draft.trim()
    if (!prompt || busy || !imageGen?.capabilitiesReady) return
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) return
    const touched = patchProductionImageNode(latest, node.id, { prompt })
    if (!touched) return
    const expectedOperationId = touched.imageNodes?.find((item) => item.id === node.id)?.operationId
    if (expectedOperationId === undefined) return
    session.upsertProductionRoll(touched)
    draftDirty.current = false
    try {
      const job = await imageGen.createJob({
        prompt,
        mode: 'text_to_image',
        size: imageSizeForAspectRatio(rollShootSettings(latest, settings).aspectRatio),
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
      const current = session.getProductionRoll(currentRoll.roll.id)
      if (!current) return
      const next = patchProductionImageNode(current, node.id, { imageAssetId: assetId }, expectedOperationId)
      if (next) session.upsertProductionRoll(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('production.nodes.imageGenFailed'))
    }
  }

  return (
    <FlowNodeFrame
      testId={`flow-image-node-${node.id}`}
      selected={selected}
      onRemove={() => removeNode(`image:${node.id}`)}
      agentReference={{
        type: 'production-node', nodeType: 'image', label: t('production.nodes.imageNode'), entityId: node.id,
        episodeId: currentRoll.roll.episodeId, sceneId: scene.sceneId, rollId: currentRoll.roll.id,
      }}
      className="dl-flow-card w-72"
    >
      <div className="border-b border-border/60 px-3 py-2">
        <Input
          aria-label={t('production.nodes.imageName')}
          value={nameDraft}
          className="nodrag h-6 border-transparent px-1 py-0 text-[11px] font-semibold tracking-wide text-muted-foreground"
          onChange={(event) => {
            nameDirty.current = true
            setNameDraft(event.target.value)
          }}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
          }}
        />
      </div>
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <div className="group relative">
          <ImageArea
            imageUrl={node.imageAssetId ? assetStore.url(node.imageAssetId) : null}
            alt={t('production.nodes.imageRefAlt')}
            placeholder={t('production.nodes.imagePlaceholder')}
            className="aspect-video w-full overflow-hidden rounded-lg border border-dashed border-border"
            actions={
              <div className="nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={node.imageAssetId ? t('production.nodes.replaceImage') : t('production.nodes.uploadImage')}
                  title={node.imageAssetId ? t('production.nodes.replaceImage') : t('production.nodes.uploadImage')}
                  className="bg-black/50! text-white hover:bg-black/60! hover:text-white!"
                  onClick={() => uploadInput.current?.click()}
                >
                  <Upload />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={busy || !imageGen?.capabilitiesReady || !draft.trim()}
                  aria-label={node.imageAssetId ? t('production.nodes.regenerateImage') : t('production.nodes.generateImage')}
                  title={node.imageAssetId ? t('production.nodes.regenerateImage') : t('production.nodes.generateImage')}
                  className="bg-black/50! text-white hover:bg-black/60! hover:text-white!"
                  onClick={() => void generate()}
                >
                  {busy ? <Loader2 className="animate-spin" /> : node.imageAssetId ? <RefreshCw /> : <Sparkles />}
                </Button>
              </div>
            }
          />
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
        </div>
        <Textarea
          value={draft}
          disabled={busy}
          aria-label={t('production.nodes.imagePrompt')}
          placeholder={t('production.nodes.imagePromptPlaceholder')}
          className="nodrag min-h-16 resize-none text-xs"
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
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title={t('production.nodes.genFailed')}
            message={imageState.failedJob.error?.message ?? t('script.mentionCard.retryLater')}
            onRetry={() => void generate()}
          />
        )}
      </div>
      <Handle type="source" position={Position.Right} />
    </FlowNodeFrame>
  )
}

/** 单张与批量生图共用同一请求链，确保 references、binding 与同步回填一致。
 *  t 由调用组件传入:extraImages 的 label 是 { key, params },在此按当前
 *  语言展开后送 imageGen(参考说明进 brief,随创建期语言持久化)。 */
async function generateProductionShotImage(
  flow: ProductionFlowContextValue,
  shot: ProductionShot,
  t: TFunction,
): Promise<void> {
  const { session, entityStore, settings, location, characters, imageGen, scene, currentRoll } = flow
  if (!imageGen?.capabilitiesReady) return
  const prompt = resolveInlineMentionText(shot.text, shot.mentions, entityStore, {
    missingCharacter: 'skip',
  })
  const roll = currentRoll.roll
  const shootSettings = rollShootSettings(roll, settings)
  const referenceMode = rollReferenceMode(roll)
  // 两种模式共用同一组显性锚点(画布可见卡片);智能补全时服务端 Agent 只在
  // 此集合之外补充,manual 时锁定不再扩充。
  const { ids: referenceAssetIds, labels, note, truncated } = collectRollReferences({
    references: flow.references,
    extraImages: productionImageReferences(roll).map((ref) => ({
      assetId: ref.assetId,
      label: ref.label.params ? t(ref.label.key, ref.label.params) : t(ref.label.key),
    })),
    maxReferences: imageGen.maxReferences,
  })
  const aspectRatio = shootSettings.aspectRatio
  const job = await imageGen.createJob({
    prompt,
    ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
    referenceMissingPolicy: 'skip',
    ...(referenceMode === 'manual' ? { referenceMode } : {}),
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    size: imageSizeForAspectRatio(aspectRatio),
    targetAssetType: 'production_shot',
    refId: shot.id,
    binding: { entity: 'productionShot', entityId: shot.id, sceneId: scene.sceneId },
    brief: {
      ...(shootSettings.artStyle !== undefined && shootSettings.artStyle !== ''
        ? { artStyle: shootSettings.artStyle }
        : {}),
      ...(location ? { location: location.name } : {}),
      ...(characters.length > 0 ? { characters: characters.map((c) => c.name) } : {}),
      ...(labels.length > 0 ? { references: labels } : {}),
      ...(note !== undefined ? { note } : {}),
    },
  }, { agent: referenceMode === 'agent' || aspectRatio === 'adaptive' })
  const actualReferences = job.request.referenceAssetIds ?? []
  const planningNote = job.request.brief?.note
  if (truncated) {
    toast.info(t('production.toast.referenceTruncated'))
  } else if (actualReferences.length === 0 || noteKind(planningNote) !== undefined) {
    toast.info(t('production.toast.noReferences'))
  }
  // 同步 provider 立即成功:直接落槽;异步 provider 由 binding 回填监听写。
  const assetId = job.assetIds?.[0]
  if (job.status === 'succeeded' && assetId !== undefined) {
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

  const remove = () => {
    session.deleteProductionShot(shot.id)
    toast.success(t('production.toast.shotDeleted', { index }))
  }

  /** 分镜图链:点击直接以分镜文本(mention 回填名字)为提示词出图,无弹窗。 */
  const generate = () => generateProductionShotImage(flow, shot, t)

  return (
    <div
      data-testid={`flow-shot-${shot.id}`}
      className="grid grid-cols-[minmax(0,1fr)_250px] gap-4 rounded-lg border border-border/60 px-4 py-4"
    >
      <div className="flex min-w-0 flex-col">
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
        <div className="nodrag flow-shot-editor">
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
      <div data-testid={`flow-shot-image-${shot.id}`} className="relative self-start">
        <ImageArea
          imageUrl={shot.imageAssetId !== undefined ? assetStore.url(shot.imageAssetId) : null}
          alt={t('production.nodes.shotImageAlt', { index })}
          placeholder={t('production.nodes.noImage')}
          className="aspect-video w-full overflow-hidden rounded-lg border border-dashed border-border"
          actions={
            <div
              className={cn(
                'nodrag absolute bottom-2 right-2 z-10 flex items-center gap-1 transition-opacity focus-within:opacity-100',
                shot.imageAssetId !== undefined && 'opacity-0 group-hover:opacity-100',
              )}
            >
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={!imageGen?.capabilitiesReady || imageState?.activeJob != null}
                aria-label={shot.imageAssetId !== undefined ? t('production.nodes.regenShotImage') : t('production.nodes.genShotImage')}
                title={shot.imageAssetId !== undefined ? t('production.nodes.regenShotImage') : t('production.nodes.genShotImage')}
                className="bg-black/50! text-white hover:bg-black/60! hover:text-white!"
                data-testid={`flow-shot-gen-${shot.id}`}
                onClick={() => void generate().catch(() => {})}
              >
                <IconSwap
                  state={shot.imageAssetId !== undefined ? 'a' : 'b'}
                  iconA={<RefreshCw />}
                  iconB={<ImageIcon />}
                />
              </Button>
            </div>
          }
        />
        {imageState?.activeJob != null && (
          <div
            data-testid={`flow-shot-progress-${shot.id}`}
            className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 rounded-lg bg-background/70 text-xs text-muted-foreground"
          >
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {t('production.nodes.generating')}
          </div>
        )}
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
}: {
  testId: string
  children: React.ReactNode
  selected?: boolean | undefined
  agentReference: AgentNodeReference
  onRemove(): void
}) {
  return (
    <>
      <Handle type="source" position={Position.Right} className="opacity-0" />
      {/* 卡片主体可拖动;按钮、tab、输入区在卡片内部局部标记 nodrag。
          dl-flow-node-frame 只承担画布选中聚焦环,卡身样式由复用的
          EntityCard 自带。 */}
      <FlowNodeFrame
        testId={testId}
        className="dl-flow-node-frame w-72"
        selected={selected}
        agentReference={agentReference}
        onRemove={onRemove}
      >
        {children}
      </FlowNodeFrame>
    </>
  )
}

/** 场景参考节点:与场景总览共用完整卡片、编辑抽屉及堪景图链。 */
export function LocationFlowNode({
  data,
  selected,
}: {
  data: { locationId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, imageGen, scene, currentRoll, removeNode } = useProductionFlow()
  const location = entityStore.getLocation(data.locationId)
  if (!location) return null
  return (
    <EntityFlowNodeShell
      testId={`flow-location-${location.id}`}
      selected={selected}
      agentReference={{
        type: 'production-node',
        nodeType: 'location',
        label: location.name,
        entityId: location.id,
        episodeId: scene.episodeId,
        sceneId: scene.sceneId,
        rollId: currentRoll.roll.id,
      }}
      onRemove={() => removeNode(`location:${location.id}`)}
    >
      <EntityCardById
        kind="location"
        locationId={location.id}
        name={location.name}
        {...(imageGen ? { imageJobs: imageGen } : {})}
      />
    </EntityFlowNodeShell>
  )
}

/** 人物参考节点:与人物总览共用完整卡片、服化道 tab 及编辑交互。 */
export function CharacterFlowNode({
  data,
  selected,
}: {
  data: { characterId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, imageGen, scene, currentRoll, removeNode } = useProductionFlow()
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
    >
      <EntityCardById
        characterId={character.id}
        name={character.name}
        {...(imageGen ? { imageJobs: imageGen } : {})}
      />
    </EntityFlowNodeShell>
  )
}

/** 道具参考节点:与道具总览共用完整卡片、设定图链及编辑交互。 */
export function PropFlowNode({
  data,
  selected,
}: {
  data: { propId: string }
  selected?: boolean | undefined
}) {
  const { entityStore, imageGen, scene, currentRoll, removeNode } = useProductionFlow()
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
    >
      <EntityCardById
        kind="prop"
        propId={prop.id}
        name={prop.name}
        {...(imageGen ? { imageJobs: imageGen } : {})}
      />
    </EntityFlowNodeShell>
  )
}

/** 胶片节点(当前选中卷):分镜卡列表 + 总时长预算 + 时间轴 + 添加分镜。 */
export function RollFlowNode({ selected }: { selected?: boolean | undefined }) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const { session, scene, scriptShots, currentRoll } = flow
  const { roll, shots } = currentRoll
  const [batchSubmitting, setBatchSubmitting] = useState(false)
  const batchSubmittingRef = useRef(false)

  const budgetSec = rollBudgetSec(roll)
  const totalSec = rollTotalSec(shots)
  // 新分镜至少占 SEGMENT_MIN_SEC:剩余装不下一段时不能再新增(时长按整秒
  // 吸附,即现有分镜加总占满预算)。
  const rollFull = budgetSec - totalSec < SEGMENT_MIN_SEC - 1e-6

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  /** 新增分镜(空白或引用剧本,sourceShotId 仅溯源):默认占 SEGMENT_MIN_SEC,
   *  时长轴立即生成对应段块,之后拖分界柄/末尾柄调整。 */
  const addShot = (text: string, sourceShotId?: Shot['id']) => {
    if (rollFull) return
    session.upsertProductionShot({
      id: createId('pshot') as ProductionShot['id'],
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      rollId: roll.id,
      order: shots.length,
      text,
      durationMs: SEGMENT_MIN_SEC * 1000,
      ...(sourceShotId ? { sourceShotId } : {}),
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
      const results = await Promise.allSettled(
        missingImageShots.map((shot) => generateProductionShotImage(flow, shot, t)),
      )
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
    requestAgentPrompt(
      t('production.agent.smartShots', {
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
          episodeId: scene.episodeId,
          sceneId: scene.sceneId,
          rollId: roll.id,
        }}
        header={
          <div
            className="flex items-center justify-between gap-3"
            data-testid={`flow-roll-header-${roll.id}`}
          >
            <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">{t('production.nodes.rollTitle')}</span>
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('production.nodes.totalDuration')}</span>
              <Select
                value={String(budgetSec)}
                onValueChange={(value) => {
                  const next = Number(value)
                  // 禁用项之外的兜底:小于现有 Σ 的预算一律拒绝。
                  if (next >= totalSec - 1e-6) patchRoll({ budgetSec: next })
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={t('production.nodes.budgetAria')}
                  className="nodrag w-24 text-xs tabular-nums"
                  data-testid={`flow-roll-budget-${roll.id}`}
                >
                  {budgetSec}s
                </SelectTrigger>
                <SelectContent align="start" alignItemWithTrigger={false}>
                  {ROLL_BUDGET_OPTIONS.map((option) => {
                    const tooSmall = option < totalSec - 1e-6
                    return (
                      <SelectItem
                        key={option}
                        value={String(option)}
                        disabled={tooSmall}
                        title={tooSmall ? t('production.nodes.budgetTooSmall', { total: totalSec }) : undefined}
                        className="text-xs tabular-nums"
                        data-testid={`flow-roll-budget-${roll.id}-${option}`}
                      >
                        {option}s
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
          </div>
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
          {/* 添加分镜是列表的新增行;新段立即上时长轴,占满预算后禁用。 */}
          <div className="flex items-center justify-center gap-1.5 px-4 py-2.5" data-testid="flow-add-shot">
            <Button
              variant="ghost"
              size="xs"
              disabled={rollFull}
              title={rollFull ? t('production.nodes.rollFullTitle', { budget: budgetSec }) : undefined}
              onClick={() => addShot('')}
            >
              <Plus data-icon="inline-start" />
              {t('production.nodes.addShot')}
            </Button>
            {scriptShots.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={rollFull}
                      data-testid={`flow-add-shot-script-${roll.id}`}
                    />
                  }
                >
                  {t('production.nodes.addScriptShot')}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {scriptShots.map((scriptShot, scriptIndex) => (
                    <DropdownMenuItem
                      key={scriptShot.id}
                      data-testid={`flow-add-shot-script-${roll.id}-${scriptShot.id}`}
                      onClick={() => addShot(scriptShot.description, scriptShot.id)}
                    >
                      {scriptIndex + 1}. {scriptShot.description || t('production.nodes.emptyScriptShot')}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {rollFull && (
              <span className="text-[10px] text-muted-foreground">
                {t('production.nodes.rollFullHint', { budget: budgetSec })}
              </span>
            )}
          </div>
        </div>
        <div
          className="-mx-3 grid grid-cols-2 gap-2 border-t border-border/60 px-3 pt-2"
          data-testid={`flow-roll-actions-${roll.id}`}
        >
          <Button
            size="sm"
            className="w-full"
            disabled={rollFull}
            title={rollFull ? t('production.nodes.rollFull') : undefined}
            data-testid={`flow-roll-smart-${roll.id}`}
            onClick={requestSmartShots}
          >
            <Sparkles data-icon="inline-start" />
            {t('production.nodes.smartShots')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="w-full"
            disabled={!flow.imageGen?.capabilitiesReady || missingImageShots.length === 0 || batchSubmitting}
            title={missingImageShots.length === 0 ? t('production.nodes.allHaveImages') : t('production.nodes.batchGenTitle')}
            data-testid={`flow-roll-generate-images-${roll.id}`}
            onClick={() => void generateImages()}
          >
            <ImageIcon data-icon="inline-start" />
            {t('production.nodes.generateImages')}
          </Button>
        </div>
      </NodeShell>
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </>
  )
}

/** 拍摄节点(当前选中卷):就绪清单 + 独立风格/参数弹层 + 开拍 +
 *  成片播放与版本。尾帧接力与各段关键帧完全由分镜素材自动决定。 */
export function ShootFlowNode({ selected }: { selected?: boolean | undefined }) {
  const flow = useProductionFlow()
  // 版本时间走 app 语言的时间格式,不跟随浏览器/系统 locale(英文界面下不能
  // 冒出中文式或系统式日期)。
  const { t, i18n } = useTranslation()
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' }),
    [i18n.language],
  )
  const { session, entityStore, assetStore, settings, scene, characters, location, currentRoll, videoGen } = flow
  const [shooting, setShooting] = useState(false)
  const [shootError, setShootError] = useState<string | null>(null)
  const [keyframeNotice, setKeyframeNotice] = useState(false)
  const [truncatedKept, setTruncatedKept] = useState<number | undefined>(undefined)
  const [expandedVersionRoll, setExpandedVersionRoll] = useState<string | null>(null)
  const model = currentRoll
  const { roll, shots, video, prevLastFrameAssetId } = model
  const shootSettings = rollShootSettings(roll, settings)

  const locationBound = scene.locationId !== null && location !== null
  const budgetSec = rollBudgetSec(roll)
  const missing = missingShootPrerequisites({ locationBound, characters, shots, budgetSec })
  const canShoot = missing.length === 0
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
  const timeline = videoTimeline(shots, {
    keyframes: true,
    dictionary: entityStore,
  })

  const selectedVersion =
    video.versions.find((version) => version.videoAssetId === roll.videoSelectedAssetId) ??
    video.versions[0] ??
    null
  const selectedVersionNumber =
    selectedVersion === null
      ? null
      : video.versions.length -
        video.versions.findIndex((version) => version.videoAssetId === selectedVersion.videoAssetId)
  const versionsExpanded = expandedVersionRoll === roll.id
  const rollNameLabel = rollDisplayName(roll, model.index)

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  const shoot = async () => {
    if (!videoGen || !canShoot || !capabilitiesReady || video.activeJob !== null) return
    const first = firstFrameShot(shots)
    const firstFrameAssetId = prevLastFrameAssetId ?? first?.imageAssetId
    if (firstFrameAssetId === undefined) return
    setShootError(null)
    setShooting(true)
    try {
      const referenceMode = rollReferenceMode(roll)
      const useAgent = referenceMode === 'agent' || effectiveAspectRatio === 'adaptive'
      const maxReferences = capabilities?.maxReferenceImages ?? 0
      const keyframeCount = capabilities?.supports.keyframes === true
        ? timeline.filter((entry) => entry.keyframeAssetId !== undefined).length
        : 0
      const referenceCap = capabilities?.maxTotalImages !== undefined
        ? Math.max(0, Math.min(maxReferences, capabilities.maxTotalImages - keyframeCount))
        : maxReferences
      const locationReferences = collectLocationReferences(location)
      // 显性参考 = 画布可见卡片,两种模式都锚定;智能补全的差异只在服务端
      // 是否再补充画布外实体。
      const explicitReferences = collectRollReferences({
        references: flow.references,
        extraImages: productionImageReferences(roll).map((ref) => ({
          assetId: ref.assetId,
          label: ref.label.params ? t(ref.label.key, ref.label.params) : t(ref.label.key),
        })),
      })
      const desiredReferences = explicitReferences.ids.map((assetId, index) => ({
        assetId,
        label: explicitReferences.labels[index]!,
      }))
      const cappedReferences = desiredReferences.slice(0, referenceCap)
      const hasFrames = firstFrameAssetId !== undefined || timeline.some((entry) => entry.keyframeAssetId !== undefined)
      const unsupportedReferences = desiredReferences.length > 0 && maxReferences === 0
      const mixedReferencesDegraded =
        cappedReferences.length > 0 && hasFrames && capabilities?.supports.mixedReferences !== true
      // 以下 note 是 planner-note 协议串(写入 brief.note 送服务端,随任务
      // 持久化),不是 UI 文案:planner-note.ts 双语识别 zh/en 两种形态,客
      // 户端固定发 zh 形态,故不随界面语言 t() 化(i18n 批次约定:协议串不迁)。
      const capabilityNote = unsupportedReferences
        ? '当前模型不支持参考图,已继续生成'
        : mixedReferencesDegraded
          ? '当前模型不能混用外观参考与首帧/关键帧,已保留帧并继续生成'
          : undefined
      const actualReferences = capabilityNote ? [] : cappedReferences
      const missingLocationReference =
        referenceMode === 'agent' && location !== null && locationReferences.ids.length === 0
      const planningNote = [
        capabilityNote,
        ...(cappedReferences.length < desiredReferences.length && !capabilityNote
          ? ['参考图超出模型上限,已按卡片顺序保留']
          : []),
        ...(missingLocationReference ? ['缺少参考图:当前场地没有可用图片'] : []),
      ].filter(Boolean).join(';') || undefined
      const baseBrief = assembleSceneRollBrief({ scene, characters, location, settings: shootSettings, timeline })
      const job = await videoGen.createJob({
        prompt:
          shootSettings.artStyle !== undefined && shootSettings.artStyle !== ''
            ? t('production.shootPrompt.withStyle', {
                heading: scene.headingText,
                duration: durationSec,
                style: shootSettings.artStyle,
              })
            : t('production.shootPrompt.default', {
                heading: scene.headingText,
                duration: durationSec,
              }),
        mode: 'image_to_video',
        durationSec,
        ...(effectiveResolution !== undefined ? { resolution: effectiveResolution } : {}),
        // 仅提交所选模型支持的画幅;旧设置失效时保留服务端 adaptive 行为。
        ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
        firstFrameAssetId,
        brief: {
          ...baseBrief,
          references: actualReferences.map((asset) => asset.label),
          ...(planningNote ? { note: planningNote } : {}),
        },
        sceneId: scene.sceneId,
        rollId: roll.id,
        timeline,
        ...(shootSettings.artStyle !== undefined && shootSettings.artStyle !== ''
          ? { artStyle: shootSettings.artStyle }
          : {}),
        ...(selectedMode?.id === 'pro' ? { productionLevel: 'ultra' as const } : {}),
        referenceMode,
        referenceImageAssetIds: actualReferences.map((asset) => asset.assetId),
        referenceMissingPolicy: 'skip',
        autoReferences: false,
      }, { agent: useAgent })
      const jobNoteKind = noteKind(job.request.brief?.note)
      if (capabilityNote) {
        toast.info(
          mixedReferencesDegraded
            ? t('production.toast.mixedRefsDegraded')
            : t('production.toast.noAppearanceRef'),
        )
      } else if (missingLocationReference || jobNoteKind === 'missing-ref' || jobNoteKind === 'stale-asset') {
        toast.info(t('production.toast.noReferences'))
      }
      // 服务端降级/截断明示。
      setKeyframeNotice(job.request.keyframeDegraded === true)
      setTruncatedKept(job.request.keyframesTruncated === true ? job.request.keyframesKept : undefined)
    } catch (error) {
      setShootError(error instanceof Error ? error.message : String(error))
    } finally {
      setShooting(false)
    }
  }

  const removeVersion = (videoAssetId: string) => {
    if (roll.videoSelectedAssetId === videoAssetId) {
      const next = video.versions.find((version) => version.videoAssetId !== videoAssetId)
      patchRoll(
        next !== undefined ? { videoSelectedAssetId: next.videoAssetId } : { videoSelectedAssetId: '' },
      )
    }
  }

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
          episodeId: scene.episodeId,
          sceneId: scene.sceneId,
          rollId: roll.id,
        }}
        header={
          <div className="flex items-center gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Clapperboard className="size-3.5 text-primary" />
                {t('production.nodes.shootTitle')}
              </div>
              <p className="mt-0.5 truncate text-[11px] font-normal text-muted-foreground">
                {t(rollNameLabel.key, rollNameLabel.params)} · {rollTotalSec(shots)}s / {budgetSec}s
              </p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {busy ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                  <Loader2 className="size-3 animate-spin" />
                  {t('production.nodes.generatingBadge')}
                </span>
              ) : selectedVersion !== null ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                  <Check className="size-3" />
                  {t('production.nodes.completed')}
                </span>
              ) : canShoot ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600 dark:text-emerald-400"
                  data-testid={`flow-shoot-ready-${roll.id}`}
                >
                  <Check className="size-3" />
                  {t('production.nodes.ready')}
                </span>
              ) : (
                <Popover>
                  <PopoverTrigger
                    openOnHover
                    delay={150}
                    closeDelay={100}
                    render={
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring/50 dark:text-amber-400"
                        aria-label={t('production.nodes.missingAria', { count: missing.length })}
                        data-testid={`flow-shoot-status-${roll.id}`}
                      />
                    }
                  >
                    <AlertTriangle className="size-3" />
                    {t('production.nodes.missingCount', { count: missing.length })}
                  </PopoverTrigger>
                  <PopoverContent side="top" align="end" sideOffset={8} className="w-64 p-3 text-xs">
                    <div
                      data-testid={`flow-shoot-missing-${roll.id}`}
                      className="text-amber-700 dark:text-amber-400"
                    >
                      <p className="font-medium">{t('production.nodes.missingTitle')}</p>
                      <ul className="mt-1.5 flex flex-col gap-1">
                        {missing.map((item, index) => {
                          const names = item.params?.names
                          const params = Array.isArray(names)
                            ? {
                                ...item.params,
                                names: names.join(t('production.prereq.nameJoiner')),
                              }
                            : item.params
                          return (
                            <li key={index} className="flex items-start gap-1.5">
                              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                              {params ? t(item.key, params) : t(item.key)}
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('production.shootSettings.styleHeading')}
                      title={t('production.shootSettings.styleHeading')}
                      data-testid={`flow-shoot-style-${roll.id}`}
                    />
                  }
                >
                  <Palette />
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={8}
                  className="w-[36rem] max-w-[calc(100vw-2rem)] p-3"
                >
                  <PopoverTitle className="mb-2 text-xs font-medium">{t('production.shootSettings.styleHeading')}</PopoverTitle>
                  <ShootStyleGrid rollId={roll.id} settings={shootSettings} onChange={patchRoll} />
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('production.nodes.genParams')}
                      title={t('production.nodes.genParams')}
                      data-testid={`flow-shoot-settings-${roll.id}`}
                    />
                  }
                >
                  <Settings2 />
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={8} className="w-80 p-3">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <PopoverTitle className="text-xs font-medium">{t('production.nodes.genParams')}</PopoverTitle>
                    {selectedMode?.model && (
                      <span className="max-w-44 truncate text-[10px] text-muted-foreground" title={selectedMode.model}>
                        {selectedMode.model}
                      </span>
                    )}
                  </div>
                  <ShootGenerationSettings
                    rollId={roll.id}
                    settings={shootSettings}
                    provider={provider}
                    onChange={patchRoll}
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-1.5" aria-label={t('production.nodes.settingsSummary')}>
          <div className="flex items-center gap-2 text-[10px]">
            <span className="w-7 shrink-0 text-muted-foreground">{t('production.nodes.styleLabel')}</span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {shootSettings.artStyle !== undefined && shootSettings.artStyle !== ''
                ? shootSettings.artStyle
                : t('production.shootSettings.styles.none.name')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span className="mr-1 w-7 shrink-0 text-muted-foreground">{t('production.nodes.paramsLabel')}</span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {effectiveAspectRatio ?? t('production.nodes.defaultAspect')}
            </span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {effectiveResolution === '4k' ? '4K' : (effectiveResolution ?? t('production.nodes.defaultResolution'))}
            </span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {selectedMode?.label ?? 'Standard'}
            </span>
          </div>
        </div>
        {videoGen ? (
          <Button
            size="sm"
            disabled={!canShoot || !capabilitiesReady || video.activeJob !== null || shooting}
            data-testid={`flow-shoot-${roll.id}`}
            onClick={() => void shoot()}
          >
            {video.activeJob !== null || shooting ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <Clapperboard data-icon="inline-start" />
            )}
            {video.activeJob !== null || shooting
              ? t('production.nodes.shooting')
              : video.versions.length > 0
                ? t('production.nodes.reshoot')
                : t('production.nodes.startShoot')}
          </Button>
        ) : (
          <Button
            size="sm"
            disabled
            title={t('production.nodes.videoUnavailable')}
            data-testid={`flow-shoot-${roll.id}`}
          >
            <Clapperboard data-icon="inline-start" />
            {t('production.nodes.startShoot')}
          </Button>
        )}
        {shootError !== null && (
          <p data-testid={`flow-shoot-error-${roll.id}`} className="text-xs text-destructive">
            {shootError}
          </p>
        )}
        {keyframeNotice && (
          <p
            data-testid={`flow-shoot-keyframe-notice-${roll.id}`}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
          >
            {t('production.nodes.keyframeUnsupported')}
          </p>
        )}
        {truncatedKept !== undefined && (
          <p
            data-testid={`flow-shoot-keyframes-truncated-${roll.id}`}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
          >
            {t('production.nodes.keyframesTruncated', { kept: Math.max(truncatedKept - 1, 0) })}
          </p>
        )}
        {video.failedJob && !video.activeJob && (
          <InlineGenError
            title={t('production.nodes.shootFailed')}
            message={video.failedJob.error?.message ?? t('production.nodes.shootFailed')}
            onRetry={() => void shoot()}
          />
        )}
        {selectedVersion !== null && (
          <video
            key={selectedVersion.videoAssetId}
            data-testid={`flow-video-${roll.id}`}
            controls
            preload="metadata"
            src={assetStore.url(selectedVersion.videoAssetId)}
            className="w-full rounded-lg ring-1 ring-foreground/10"
          />
        )}
        {video.versions.length > 0 && (
          <div className="flex flex-col gap-1">
            <button
              type="button"
              className="flex items-center gap-1 self-start text-[11px] text-muted-foreground hover:text-foreground"
              aria-expanded={versionsExpanded}
              onClick={() => setExpandedVersionRoll(versionsExpanded ? null : roll.id)}
            >
              <ChevronRight
                className={cn('size-3 transition-transform', versionsExpanded && 'rotate-90')}
              />
              <span>{t('production.nodes.history', { count: video.versions.length })}</span>
              {selectedVersionNumber !== null && (
                <span>{t('production.nodes.currentVersion', { number: selectedVersionNumber })}</span>
              )}
            </button>
            {/* 历史版本列表始终挂载,折叠收进 0fr 轨道(card-resize 的 grid 变体);
                inert 让折叠态内容退出键盘/读屏导航。 */}
            <div
              className={cn('t-resize-rows', versionsExpanded ? '[grid-template-rows:1fr]' : '[grid-template-rows:0fr]')}
            >
              <ol
                className="t-resize-rows-content flex flex-col gap-0.5"
                data-testid={`flow-versions-${roll.id}`}
                {...(versionsExpanded ? {} : { inert: true })}
              >
              {video.versions.map((version, versionIndex) => {
                const selected = version.videoAssetId === selectedVersion?.videoAssetId
                return (
                  <li
                    key={version.jobId}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs',
                      selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/40',
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      aria-current={selected ? 'true' : undefined}
                      data-testid={`flow-version-select-${version.jobId}`}
                      onClick={() =>
                        patchRoll({ videoSelectedAssetId: version.videoAssetId })
                      }
                    >
                      <span className="shrink-0 font-medium">V{video.versions.length - versionIndex}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {timeFormat.format(new Date(version.createdAt))}
                      </span>
                      {selected && <Check className="size-3.5 shrink-0" />}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('production.nodes.deselectVersion', { number: video.versions.length - versionIndex })}
                      title={t('production.nodes.versionRemoveHint')}
                      data-testid={`flow-version-remove-${version.jobId}`}
                      onClick={() => removeVersion(version.videoAssetId)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                )
              })}
              </ol>
            </div>
          </div>
        )}
      </NodeShell>
    </>
  )
}
