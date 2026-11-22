import { useRef, useState } from 'react'
import { FilmStrip, CircleNotch as Loader2, MagicWand, Sparkle, TextT, Upload } from '@phosphor-icons/react'
import { createId } from '@dreamloom/script-core'
import type { ProductionImageNodeId, ProductionTextNodeId } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'
import { useProductionFlow } from './flow-context.js'
import {
  EntityPickerContent,
  type ProductionEntityGroup,
  useProductionEntityGroups,
} from './ProductionEntityPicker.js'
import {
  rollReferenceMode,
  rollShootSettings,
  rollUsesStoryboardReference,
} from './reference-config.js'
import { productionImageNextDefaultName } from './image-nodes.js'

/**
 * 画布底部工具条:向当前卷添加素材节点(角色/道具/布景)、分镜参考开关与智能补全。
 * 添加的卡片是该卷的显性参考;智能补全开启时 Agent 只补充画布上没有的实体。
 */
export function ProductionToolbar() {
  const { t } = useTranslation()
  const {
    assetStore,
    session,
    settings,
    currentRoll,
    references,
    addNode,
  } = useProductionFlow()
  const { roll } = currentRoll
  const mode = rollReferenceMode(roll)
  const storyboardReference = rollUsesStoryboardReference(roll)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadImageInput = useRef<HTMLInputElement>(null)
  const groups = useProductionEntityGroups()

  const visibleNodeIds = new Set([
    ...references.characters.map((entity) => `character:${entity.id}`),
    ...references.props.map((entity) => `prop:${entity.id}`),
    ...references.sets.map((entity) => `set:${entity.id}`),
  ])

  const addGenerateImageNode = () => {
    const latest = session.getProductionRoll(roll.id)
    if (!latest) return
    const now = Date.now()
    const name = productionImageNextDefaultName(latest.imageNodes ?? [], 'generate')
    const rollAspectRatio = rollShootSettings(latest, settings).aspectRatio
    const aspectRatio =
      rollAspectRatio !== undefined && rollAspectRatio !== 'adaptive'
        ? rollAspectRatio
        : '1:1'
    session.upsertProductionRoll({
      ...latest,
      imageNodes: [
        ...(latest.imageNodes ?? []),
        {
          id: createId('pimage') as ProductionImageNodeId,
          name: t(name.key, name.params),
          kind: 'generate',
          prompt: '',
          aspectRatio,
          createdAt: now,
          updatedAt: now,
        },
      ],
    })
  }

  const uploadImageNode = async (file: File) => {
    if (uploadingImage) return
    setUploadingImage(true)
    try {
      const { assetId } = await assetStore.upload(file, 'production_image')
      const latest = session.getProductionRoll(roll.id)
      if (!latest) return
      const now = Date.now()
      const name = productionImageNextDefaultName(latest.imageNodes ?? [], 'upload')
      session.upsertProductionRoll({
        ...latest,
        imageNodes: [
          ...(latest.imageNodes ?? []),
          {
            id: createId('pimage') as ProductionImageNodeId,
            name: t(name.key, name.params),
            kind: 'upload',
            prompt: '',
            imageAssetId: assetId,
            imageVersionAssetIds: [assetId],
            createdAt: now,
            updatedAt: now,
          },
        ],
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('production.nodes.imageUploadFailed'),
      )
    } finally {
      setUploadingImage(false)
    }
  }

  return (
    <div
      role="toolbar"
      aria-label={t('production.toolbar.label')}
      data-testid="production-toolbar"
      className="nodrag absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/60 bg-background/70 p-1 text-popover-foreground shadow-[0_18px_55px_-24px_rgba(0,0,0,0.9)] backdrop-blur-2xl"
      onMouseDown={(event) => event.stopPropagation()}
    >
      {groups.map((group) => (
        <EntityPicker
          key={group.kind}
          group={group}
          isVisible={(nodeId) => visibleNodeIds.has(nodeId)}
          onAdd={addNode}
        />
      ))}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('production.toolbar.addImage')}
        title={t('production.toolbar.addImage')}
        data-testid="production-add-image"
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={addGenerateImageNode}
      >
        <MagicWand className="size-4" />
        <span className="sr-only">{t('production.toolbar.addImage')}</span>
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('production.toolbar.addUploadImage')}
        title={t('production.toolbar.addUploadImage')}
        data-testid="production-add-upload-image"
        disabled={uploadingImage}
        aria-busy={uploadingImage}
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={() => uploadImageInput.current?.click()}
      >
        {uploadingImage
          ? <Loader2 className="size-4 animate-spin" />
          : <Upload className="size-4" />}
        <span className="sr-only">{t('production.toolbar.addUploadImage')}</span>
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('production.toolbar.addText')}
        title={t('production.toolbar.addText')}
        data-testid="production-add-text"
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={() => {
          const latest = session.getProductionRoll(roll.id)
          if (!latest) return
          const now = Date.now()
          session.upsertProductionRoll({
            ...latest,
            textNodes: [
              ...(latest.textNodes ?? []),
              {
                id: createId('ptext') as ProductionTextNodeId,
                name: t('production.textDefaultName', { index: (latest.textNodes?.length ?? 0) + 1 }),
                text: '',
                format: 'plain',
                createdAt: now,
                updatedAt: now,
              },
            ],
          })
        }}
      >
        <TextT className="size-4" />
        <span className="sr-only">{t('production.toolbar.text')}</span>
      </Button>
      <span
        role="separator"
        aria-orientation="vertical"
        className="mx-1 h-5 w-px shrink-0 bg-border/80"
      />
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="flex h-8 items-center gap-1 rounded-full px-2 text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground">
              <FilmStrip className="size-3.5" />
              <span className="sr-only">{t('production.toolbar.storyboardReference')}</span>
              <Switch
                size="sm"
                aria-label={t('production.toolbar.storyboardReference')}
                data-testid={`production-storyboard-reference-${roll.id}`}
                checked={storyboardReference}
                onCheckedChange={(checked) => {
                  const latest = session.getProductionRoll(roll.id)
                  if (latest) {
                    session.upsertProductionRoll({
                      ...latest,
                      useStoryboardReference: checked,
                    })
                  }
                }}
              />
            </span>
          }
        />
        <TooltipContent side="top">
          {storyboardReference
            ? t('production.toolbar.storyboardReferenceOn')
            : t('production.toolbar.storyboardReferenceOff')}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="flex h-8 items-center gap-1 rounded-full px-2 text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground">
              <Sparkle className="size-3.5" />
              <span className="sr-only">{t('production.toolbar.smartComplete')}</span>
              <Switch
                size="sm"
                aria-label={t('production.toolbar.smartComplete')}
                checked={mode === 'agent'}
                onCheckedChange={(checked) => {
                  const latest = session.getProductionRoll(roll.id)
                  if (latest) {
                    session.upsertProductionRoll({
                      ...latest,
                      referenceMode: checked ? 'agent' : 'manual',
                    })
                  }
                }}
              />
            </span>
          }
        />
        <TooltipContent side="top">
          {mode === 'agent'
            ? t('production.toolbar.smartTooltipAgent')
            : t('production.toolbar.smartTooltipManual')}
        </TooltipContent>
      </Tooltip>
      <input
        ref={uploadImageInput}
        type="file"
        accept="image/*"
        data-testid="production-upload-image-input"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void uploadImageNode(file)
        }}
      />
    </div>
  )
}

function EntityPicker({
  group,
  isVisible,
  onAdd,
}: {
  group: ProductionEntityGroup
  isVisible(nodeId: string): boolean
  onAdd(nodeId: string): void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const Icon = group.icon

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
    >
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            data-testid={`production-add-${group.kind}`}
            aria-label={t('production.toolbar.addCardAria', { kind: group.label })}
            title={group.label}
            className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          />
        }
      >
        <Icon className="size-4" />
        <span className="sr-only">{group.label}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="center" sideOffset={12} className="w-80 p-2">
        <EntityPickerContent
          group={group}
          isVisible={isVisible}
          onAdd={(nodeId) => {
            onAdd(nodeId)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
