import { useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import {
  At as AtSign,
  CaretDown,
  Clock,
  Image as ImageIcon,
  Images,
  Plus,
  Sparkle as Sparkles,
  Trash as Trash2,
} from '@phosphor-icons/react'
import { createId, findArtStyle, resolveInlineMentionText, ROLL_MAX_SEC } from '@dreamloom/script-core'
import type { InlineMention, ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { runWithConcurrency } from '@/lib/concurrency'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { ImageArea } from '../components/ImageArea.js'
import { ImageGenerationOverlay } from '../components/ImageGenerationOverlay.js'
import { GenErrorAlert } from '../components/GenErrorAlert.js'
import { ShotDescriptionEditor } from '../components/ShotDescriptionEditor.js'
import { collectProductionShotReferences } from '../imagegen/references.js'
import { imageSizeForAspectRatio, rollReferenceMode, rollShootSettings } from './reference-config.js'
import { productionImageReferences } from './image-nodes.js'
import { imageNodeDisplayName } from './node-references.js'
import { GenerateNodeButton } from '../components/GenerateNodeButton.js'
import { noteKind } from './planner-note.js'
import { prepareStyleImageJob } from './style-references.js'
import {
  SEGMENT_MIN_SEC,
  rollBudgetSec,
  rollDisplayName,
  rollTotalSec,
  shotReferenceHandleId,
} from './flow-model.js'
import { RollTimeline, segmentColor } from './roll-timeline.js'
import { useProductionFlow, type ProductionFlowContextValue } from './flow-context.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import { NodeShell } from './FlowNodeFrame.js'
import { nodeInputPortRail, FlowSourceHandle, NodeInputPort } from './NodePorts.js'
import { ImageReferenceChip } from './NodeReferenceChip.js'
import { ImageModelControl } from './ImageModelControl.js'
import {
  imageModelCanGenerate,
  imageModelMaxReferences,
  imageModelRequest,
  resolveImageModel,
} from '../imagegen/model-selection.js'

/** 批量提交时的请求并发上限；真正执行由服务端队列按剧目限制为 2。 */
const BATCH_IMAGE_CONCURRENCY = 2

/** 单张与批量生图共用同一请求链，确保 references、binding 与同步回填一致。 */
async function generateProductionShotImage(
  flow: ProductionFlowContextValue,
  shot: ProductionShot,
  t: TFunction,
): Promise<void> {
  const { session, entityStore, assetStore, settings, artStyles, set, imageGen, scene, currentRoll, references } = flow
  if (!imageGen) return
  const resolvedModel = resolveImageModel(imageGen.providers, imageGen.defaultProvider, shot.modelSelection)
  if (!imageModelCanGenerate(resolvedModel)) return
  const maxReferences = imageModelMaxReferences(resolvedModel)
  const prompt = resolveInlineMentionText(shot.text, shot.mentions, entityStore, {
    missingCharacter: 'skip',
  })
  const roll = currentRoll.roll
  const extraImages = productionImageReferences(roll, { nodeIds: shot.referenceNodeIds ?? [] }).map(
    ({ assetId, label }) => ({ assetId, label: t(label.key, label.params ?? {}) }),
  )
  const shootSettings = rollShootSettings(roll, settings)
  const styleReference = maxReferences > 0
    ? findArtStyle(artStyles, shootSettings.artStyle)?.referenceImage
    : undefined
  const referenceMode = rollReferenceMode(roll)
  const contentLanguage = session.getContentLanguage() ?? 'zh-CN'
  const {
    ids: referenceAssetIds,
    labels,
    characters,
    truncated,
    note,
  } = collectProductionShotReferences({
    contentLanguage,
    extraImages,
    sets: references.sets,
    mentions: shot.mentions,
    dictionary: entityStore,
    maxReferences: maxReferences - (styleReference ? 1 : 0),
  })
  const aspectRatio = shootSettings.aspectRatio
  const createdJob = await imageGen.createJob({
    ...imageModelRequest(resolvedModel),
    prompt,
    contentLanguage,
    ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
    referenceMissingPolicy: 'skip',
    referenceMode: 'manual',
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    size: imageSizeForAspectRatio(aspectRatio),
    targetAssetType: 'production_shot',
    refId: shot.id,
    binding: { entity: 'productionShot', entityId: shot.id, sceneId: scene.sceneId },
    brief: {
      ...(shootSettings.artStyle !== undefined
        ? { artStyle: shootSettings.artStyle }
        : {}),
      ...(set ? { set: set.name } : {}),
      ...(characters.length > 0 ? { characters } : {}),
      ...(labels.length > 0 ? { references: labels } : {}),
      ...(note !== undefined ? { note } : {}),
    },
  }, {
    agent: referenceMode === 'agent' || aspectRatio === 'adaptive',
    prepareBody: prepareStyleImageJob(assetStore, styleReference, contentLanguage),
  })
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
  const imageJob = imageState?.activeJob
  const resolvedModel = resolveImageModel(
    imageGen?.providers ?? [],
    imageGen?.defaultProvider ?? null,
    shot.modelSelection,
  )
  const modelReady = imageModelCanGenerate(resolvedModel)
  const modelUnavailable = resolvedModel.explicit && !resolvedModel.available
  const busy = imageJob != null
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
    return [{
      sourceId,
      name: imageNodeDisplayName(imageNodes, node, t),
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

  const selectModel = (modelSelection: NonNullable<ProductionShot['modelSelection']>) => {
    const latest = session.getProductionShot(shot.id)
    if (!latest) return
    session.upsertProductionShot({ ...latest, modelSelection })
  }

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
        <div className="relative rounded-lg">
          <ImageArea
            imageUrl={shot.imageAssetId !== undefined ? assetStore.url(shot.imageAssetId) : null}
            alt={t('production.nodes.shotImageAlt', { index })}
            placeholder={t('production.nodes.noImage')}
            className="h-44 w-full overflow-hidden rounded-[inherit] border border-dashed border-border"
            actions={
              <div
                data-testid={`flow-shot-image-actions-${shot.id}`}
                className={cn(
                  'nodrag absolute bottom-2 z-10 flex items-center gap-1.5 transition-[opacity,transform] duration-150 ease-out',
                  !modelUnavailable &&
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
                <ImageModelControl
                  providers={imageGen?.providers ?? []}
                  defaultProvider={imageGen?.defaultProvider ?? null}
                  selection={shot.modelSelection}
                  onChange={selectModel}
                  disabled={busy}
                  collisionBoundary={flow.canvasElement}
                  testId={`flow-shot-model-${shot.id}`}
                />
                <GenerateNodeButton
                  label={generateLabel}
                  title={generateLabel}
                  busy={busy}
                  disabled={!modelReady || busy}
                  glass={hasImage}
                  testId={`flow-shot-gen-${shot.id}`}
                  onClick={() => void generate().catch(() => {})}
                />
              </div>
            }
          />
          <ImageGenerationOverlay
            busy={busy}
            status={imageJob ? t(`generationQueue.status.${imageJob.status}`) : undefined}
            statusTestId={`flow-shot-progress-${shot.id}`}
          />
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <GenErrorAlert
            title={t('production.nodes.genFailed')}
            message={imageState.failedJob.error?.message ?? t('production.nodes.genFailed')}
            onRetry={() => void generate().catch(() => {})}
          />
        )}
      </div>
    </div>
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
  const canGenerateShotImage = (shot: ProductionShot) => imageModelCanGenerate(
    resolveImageModel(
      flow.imageGen?.providers ?? [],
      flow.imageGen?.defaultProvider ?? null,
      shot.modelSelection,
    ),
  )
  const generateImages = async () => {
    if (batchSubmittingRef.current || !flow.imageGen) return
    const latestShots = missingImageShots
      .map((shot) => session.getProductionShot(shot.id))
      .filter((shot): shot is ProductionShot => shot !== undefined && shot.imageAssetId === undefined)
    if (latestShots.length === 0 || !latestShots.every(canGenerateShotImage)) return
    batchSubmittingRef.current = true
    setBatchSubmitting(true)
    try {
      const results: PromiseSettledResult<void>[] = []
      await runWithConcurrency(latestShots, BATCH_IMAGE_CONCURRENCY, async (shot) => {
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
        toast.success(t('production.toast.batchSubmitted', { count: latestShots.length }))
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
                  variant="accent"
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
                    missingImageShots.length === 0 ||
                    !missingImageShots.every(canGenerateShotImage) ||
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
