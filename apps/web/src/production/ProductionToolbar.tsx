import { useRef, useState } from 'react'
import { MapPin, Package, User, Image as ImageIcon, CircleNotch as Loader2, Sparkle, TextT, Upload } from '@phosphor-icons/react'
import { createId } from '@dreamloom/script-core'
import type { ProductionImageNodeId, ProductionTextNodeId } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { InputClear } from '@/components/ui/input-clear'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'
import { useProductionFlow } from './flow-context.js'
import { rollReferenceMode, rollShootSettings } from './reference-config.js'

type EntityKind = 'character' | 'prop' | 'location'

/**
 * 画布底部工具条:向当前卷添加素材节点(人物/道具/场地) + 智能补全开关。
 * 添加的卡片是该卷的显性参考;智能补全开启时 Agent 只补充画布上没有的实体。
 */
export function ProductionToolbar() {
  const { t } = useTranslation()
  const {
    entityStore,
    assetStore,
    session,
    settings,
    currentRoll,
    references,
    addNode,
  } = useProductionFlow()
  const { roll } = currentRoll
  const mode = rollReferenceMode(roll)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadImageInput = useRef<HTMLInputElement>(null)

  const visibleNodeIds = new Set([
    ...references.characters.map((entity) => `character:${entity.id}`),
    ...references.props.map((entity) => `prop:${entity.id}`),
    ...references.locations.map((entity) => `location:${entity.id}`),
  ])

  const groups: {
    kind: EntityKind
    label: string
    icon: typeof User
    entities: readonly { id: string; name: string; imageUrl?: string | undefined }[]
  }[] = [
    // 人物用头像(avatarAssetId),道具/场地用参考图(imageAssetId);
    // 无图实体回退为类型图标。
    {
      kind: 'character',
      label: t('production.toolbar.kind.character'),
      icon: User,
      entities: entityStore.getCharacters().map((entity) => ({
        id: entity.id,
        name: entity.name,
        imageUrl: entity.avatarAssetId ? assetStore.url(entity.avatarAssetId) : undefined,
      })),
    },
    {
      kind: 'prop',
      label: t('production.toolbar.kind.prop'),
      icon: Package,
      entities: entityStore.getProps().map((entity) => ({
        id: entity.id,
        name: entity.name,
        imageUrl: entity.imageAssetId ? assetStore.url(entity.imageAssetId) : undefined,
      })),
    },
    {
      kind: 'location',
      label: t('production.toolbar.kind.location'),
      icon: MapPin,
      entities: entityStore.getLocations().map((entity) => ({
        id: entity.id,
        name: entity.name,
        imageUrl: entity.imageAssetId ? assetStore.url(entity.imageAssetId) : undefined,
      })),
    },
  ]

  const addGenerateImageNode = () => {
    const latest = session.getProductionRoll(roll.id)
    if (!latest) return
    const now = Date.now()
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
          name: t('production.imageDefaultName', { index: (latest.imageNodes?.length ?? 0) + 1 }),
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
      session.upsertProductionRoll({
        ...latest,
        imageNodes: [
          ...(latest.imageNodes ?? []),
          {
            id: createId('pimage') as ProductionImageNodeId,
            name: t('production.imageDefaultName', { index: (latest.imageNodes?.length ?? 0) + 1 }),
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
        <ImageIcon className="size-4" />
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
  group: { kind: EntityKind; label: string; icon: typeof User; entities: readonly { id: string; name: string; imageUrl?: string | undefined }[] }
  isVisible(nodeId: string): boolean
  onAdd(nodeId: string): void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const Icon = group.icon
  const keyword = query.trim().toLowerCase()
  const filtered = group.entities.filter((entity) => entity.name.toLowerCase().includes(keyword))

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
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
      <PopoverContent side="top" align="center" sideOffset={12} className="w-56 p-2">
        <InputClear
          value={query}
          onChange={setQuery}
          aria-label={t('production.toolbar.searchAria', { kind: group.label })}
          placeholder={t('production.toolbar.searchPlaceholder', { kind: group.label })}
          className="h-7 text-xs"
        />
        <div className="mt-1.5 flex max-h-56 flex-col gap-0.5 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              {group.entities.length === 0
                ? t('production.toolbar.emptyDict', { kind: group.label })
                : t('production.toolbar.noMatch')}
            </p>
          ) : (
            filtered.map((entity) => {
              const nodeId = `${group.kind}:${entity.id}`
              const visible = isVisible(nodeId)
              return (
                <button
                  key={entity.id}
                  type="button"
                  disabled={visible}
                  data-testid={`production-add-option-${nodeId}`}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => {
                    onAdd(nodeId)
                    setOpen(false)
                    setQuery('')
                  }}
                >
                  {entity.imageUrl ? (
                    <img src={entity.imageUrl} alt="" className="size-4 shrink-0 rounded object-cover" />
                  ) : (
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{entity.name}</span>
                  {visible && <span className="shrink-0 text-[10px] text-muted-foreground">{t('production.toolbar.added')}</span>}
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
