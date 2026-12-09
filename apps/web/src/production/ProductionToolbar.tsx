import { useRef, useState } from 'react'
import { FilmStrip, Sparkle } from '@phosphor-icons/react'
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
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { useProductionFlow } from './flow-context.js'
import { ProductionAddNodeMenu } from './ProductionAddNodeMenu.js'
import { ProductionMediaPicker } from './ProductionMediaPicker.js'
import { rollReferenceMode, rollUsesStoryboardReference } from './reference-config.js'

/**
 * 画布底部工具条:向当前卷添加节点、分镜参考开关与智能补全。
 * 添加的卡片是该卷的显性参考;智能补全开启时 Agent 只补充画布上没有的实体。
 */
export function ProductionToolbar({ onPickStage, onAddImage, onAddText, onUploadMedia, onImportMedia }: {
  onPickStage(): void
  onAddImage(): void
  onAddText(): void
  onUploadMedia(file: File, kind: 'image' | 'video'): Promise<void>
  onImportMedia(entryId: string, assetId: string, name: string): Promise<void>
}) {
  const { t } = useTranslation()
  const { session, currentRoll } = useProductionFlow()
  const { roll } = currentRoll
  const mode = rollReferenceMode(roll)
  const storyboardReference = rollUsesStoryboardReference(roll)
  const [uploadingMedia, setUploadingMedia] = useState(false)
  const [invalidFileType, setInvalidFileType] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const uploadInput = useRef<HTMLInputElement>(null)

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
      <ProductionAddNodeMenu
        trigger={addButton}
        uploading={uploadingMedia}
        onPickStage={onPickStage}
        onAddImage={onAddImage}
        onAddText={onAddText}
        onPickLibrary={() => setLibraryOpen(true)}
        onUpload={() => uploadInput.current?.click()}
      />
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
      {libraryOpen && (
        <ProductionMediaPicker trigger={addButton} onImport={onImportMedia} onClose={() => setLibraryOpen(false)} />
      )}
      <AlertDialog open={invalidFileType} onOpenChange={setInvalidFileType}>
        <AlertDialogContent finalFocus={addButton}>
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
