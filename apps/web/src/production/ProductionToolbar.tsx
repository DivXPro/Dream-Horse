import { useRef, useState } from 'react'
import { Cube, FilmStrip, CircleNotch as Loader2, MagicWand, Sparkle, TextT, Upload } from '@phosphor-icons/react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { useProductionFlow } from './flow-context.js'
import {
  EntityPickerContent,
  type ProductionEntityGroup,
  useProductionEntityGroups,
} from './ProductionEntityPicker.js'
import { rollReferenceMode, rollUsesStoryboardReference } from './reference-config.js'

/**
 * 画布底部工具条:向当前卷添加素材节点(角色/道具/布景)、分镜参考开关与智能补全。
 * 添加的卡片是该卷的显性参考;智能补全开启时 Agent 只补充画布上没有的实体。
 */
export function ProductionToolbar({ onPickStage, onAddImage, onAddText, onUploadMedia }: {
  onPickStage(): void
  onAddImage(): void
  onAddText(): void
  onUploadMedia(file: File, kind: 'image' | 'video'): Promise<void>
}) {
  const { t } = useTranslation()
  const {
    session,
    currentRoll,
    references,
    addNode,
  } = useProductionFlow()
  const { roll } = currentRoll
  const mode = rollReferenceMode(roll)
  const storyboardReference = rollUsesStoryboardReference(roll)
  const [uploadingMedia, setUploadingMedia] = useState(false)
  const [invalidFileType, setInvalidFileType] = useState(false)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const groups = useProductionEntityGroups()

  const visibleNodeIds = new Set([
    ...references.characters.map((entity) => `character:${entity.id}`),
    ...references.props.map((entity) => `prop:${entity.id}`),
    ...references.sets.map((entity) => `set:${entity.id}`),
  ])

  const uploadMediaNode = async (file: File) => {
    if (uploadingMedia) return
    const [kind, subtype] = file.type.split('/')
    if (!subtype || (kind !== 'image' && kind !== 'video')) {
      setInvalidFileType(true)
      return
    }
    setUploadingMedia(true)
    try {
      await onUploadMedia(file, kind)
    } catch (error) {
      toast.error(errorText(error, t))
    } finally {
      setUploadingMedia(false)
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
        aria-label={t('production.media.addStage')}
        title={t('production.media.addStage')}
        data-testid="production-add-stage"
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={onPickStage}
      >
        <Cube className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('production.toolbar.addImage')}
        title={t('production.toolbar.addImage')}
        data-testid="production-add-image"
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={onAddImage}
      >
        <MagicWand className="size-4" />
        <span className="sr-only">{t('production.toolbar.addImage')}</span>
      </Button>
      <Button
        ref={uploadButton}
        variant="ghost"
        size="icon-sm"
        aria-label={t('production.media.upload')}
        title={t('production.media.upload')}
        disabled={uploadingMedia}
        aria-busy={uploadingMedia}
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={() => uploadInput.current?.click()}
      >
        {uploadingMedia
          ? <Loader2 className="size-4 animate-spin" />
          : <Upload className="size-4" />}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('production.toolbar.addText')}
        title={t('production.toolbar.addText')}
        data-testid="production-add-text"
        className="size-8 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        onClick={onAddText}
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
        <TooltipContent side="top" className="max-w-64 whitespace-normal">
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
        ref={uploadInput}
        type="file"
        accept="image/*,video/*"
        data-testid="production-upload-media-input"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void uploadMediaNode(file)
        }}
      />
      <AlertDialog open={invalidFileType} onOpenChange={setInvalidFileType}>
        <AlertDialogContent finalFocus={uploadButton}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('production.media.invalidFileType')}</AlertDialogTitle>
            <AlertDialogDescription>{t('production.media.supportedFileTypes')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel variant="default">{t('common.confirm')}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
