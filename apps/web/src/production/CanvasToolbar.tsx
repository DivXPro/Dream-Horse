import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, CaretRight, CircleNotch, Cursor, FolderOpen, FrameCorners, Hand, Plus, SlidersHorizontal, TextAa, UploadSimple, type Icon } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { InputClear } from '@/components/ui/input-clear'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { cardIcons } from '../canvas/card-icons.js'
import { mediaAccept, mediaKindOf, normalizeMediaFile, type MediaKind } from '../canvas/media.js'
import { EntityPickerContent, type ProductionEntityGroup } from './ProductionEntityPicker.js'
import { ProductionMediaPicker } from './ProductionMediaPicker.js'
import type { CanvasModeControl } from './useCanvasMode.js'

type ToolbarProps = {
  control: CanvasModeControl
  onPickStage(): void
  onAddText(): void
  onAddImage(): void
  onImportMedia(entryId: string, assetId: string, name: string): Promise<void>
} & ({
  workspace: 'canvas'
  onAddVideo(): void
  onAddImageEdit(): void
  onUploadMedia(file: File, kind: MediaKind): Promise<void>
} | {
  workspace: 'production'
  onAddLabel(): void
  onAddField(): void
  onUploadMedia(file: File, kind: 'image' | 'video'): Promise<void>
  settings: ReactNode
  groups: ProductionEntityGroup[]
  isVisible(id: string): boolean
  onAddEntity(id: string): void
})

const toolClass = 'size-[34px] pointer-coarse:size-11 shrink rounded-lg aria-pressed:bg-accent-tint aria-pressed:text-accent-action aria-expanded:bg-accent-tint! aria-expanded:text-accent-action!'
const headingClass = 'px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground'

function ToolbarMenu({ label, icon: Icon, trigger, children, primary, busy }: {
  label: string
  icon: Icon
  trigger?: RefObject<HTMLButtonElement | null>
  children(close: () => void): ReactNode
  primary?: boolean
  busy?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <IconTooltipButton {...(trigger && { ref: trigger })} label={label} size="icon" disabled={busy} aria-busy={busy}
          className={primary ? `${toolClass} bg-accent-tint! text-accent-action!` : toolClass}>
          {busy ? <CircleNotch className="size-[17px] motion-safe:animate-spin" /> : <Icon className="size-[17px]" />}
        </IconTooltipButton>
      } />
      <PopoverContent side="top" sideOffset={10} aria-label={label}
        className="w-64 max-w-[calc(100vw-2rem)] max-h-(--available-height) overflow-y-auto overscroll-contain rounded-xl p-1.5">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}

function MenuRow({ icon: Icon, label, testId, detail, onClick }: {
  icon: Icon
  label: string
  testId: string
  detail?: ReactNode
  onClick(): void
}) {
  return (
    <Button variant="ghost" className="h-auto min-h-9 w-full justify-start gap-2.5 px-2 text-start whitespace-normal"
      data-testid={testId} onClick={onClick}>
      <Icon className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1">{label}</span>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
    </Button>
  )
}

function CreateCards({ tools, close }: { tools: ToolbarProps; close(): void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const actions: { kind: string; label: string; icon: Icon; add(): void }[] = [
    {
      kind: 'imageGen',
      label: t('canvas.imageGen'),
      icon: cardIcons.imageGen,
      add: tools.onAddImage,
    },
    ...(tools.workspace === 'canvas'
      ? [{
          kind: 'videoGen',
          label: t('canvas.videoGen'),
          icon: cardIcons.videoGen,
          add: tools.onAddVideo,
        }]
      : []),
    {
      kind: 'text',
      label: t('canvas.text'),
      icon: cardIcons.text,
      add: tools.onAddText,
    },
    ...(tools.workspace === 'production'
      ? [
          {
            kind: 'label',
            label: t('canvas.label'),
            icon: TextAa,
            add: tools.onAddLabel,
          },
          {
            kind: 'field',
            label: t('canvas.field'),
            icon: FrameCorners,
            add: tools.onAddField,
          },
        ]
      : []),
    ...(tools.workspace === 'canvas'
      ? [{
          kind: 'imageEdit',
          label: t('canvas.imageEdit'),
          icon: cardIcons.imageEdit,
          add: tools.onAddImageEdit,
        }]
      : []),
  ]
  const keyword = query.trim().toLocaleLowerCase()
  const matches = actions.filter(({ label }) => label.toLocaleLowerCase().includes(keyword))
  return (
    <>
      <InputClear value={query} onChange={setQuery} aria-label={t('production.toolbar.searchNodes')}
        placeholder={t('production.toolbar.searchNodes')} autoFocus />
      {matches.map(({ kind, label, icon, add }) => (
        <MenuRow key={kind} label={label} icon={icon}
          testId={`${tools.workspace}-add-${kind}`} onClick={() => { close(); add() }} />
      ))}
      {!matches.length && <p role="status" className="py-3 text-center text-xs text-muted-foreground">{t('production.toolbar.noNodeMatch')}</p>}
    </>
  )
}

function Resources({ tools, close, openLibrary }: { tools: ToolbarProps; close(): void; openLibrary(): void }) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<ProductionEntityGroup['kind']>()
  const group = tools.workspace === 'production' && tools.groups.find((item) => item.kind === kind)
  if (tools.workspace === 'production' && group) {
    return (
      <>
        <Button variant="ghost" size="sm" className="mb-2" onClick={() => setKind(undefined)}>
          <ArrowLeft className="rtl:rotate-180" />{t('production.toolbar.resources')}
        </Button>
        <EntityPickerContent group={group} isVisible={tools.isVisible} autoFocus
          onAdd={(id) => { close(); tools.onAddEntity(id) }} />
      </>
    )
  }
  const arrow = <CaretRight className="size-3 rtl:rotate-180" />
  return (
    <>
      <div className={headingClass}>{t('production.toolbar.resources')}</div>
      <MenuRow icon={FolderOpen} label={t('imageReferences.source.media')} detail={arrow}
        testId={`${tools.workspace}-add-library`} onClick={() => { close(); openLibrary() }} />
      <MenuRow icon={cardIcons.stage} label={t('canvas.stage')} detail={arrow}
        testId={`${tools.workspace}-add-stage`} onClick={() => { close(); tools.onPickStage() }} />
      {tools.workspace === 'production' && <>
        <div className={headingClass}>{t('production.toolbar.dramaResources')}</div>
        {tools.groups.map((item) => (
          <MenuRow key={item.kind} icon={item.icon} label={item.label} detail={arrow}
            testId={`production-add-${item.kind}`} onClick={() => setKind(item.kind)} />
        ))}
      </>}
    </>
  )
}

function Divider() {
  return <span role="separator" aria-orientation="vertical" className="h-5 w-px shrink-0 bg-border" />
}

export function CanvasToolbar(tools: ToolbarProps) {
  const { t } = useTranslation()
  const { workspace, control } = tools
  const [uploading, setUploading] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const resourceButton = useRef<HTMLButtonElement>(null)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const selectedKind = useRef<MediaKind | undefined>(undefined)
  const kinds: MediaKind[] = workspace === 'production' ? ['image', 'video'] : ['image', 'video', 'audio']

  async function upload(file: File, kind?: MediaKind) {
    const mediaFile = normalizeMediaFile(file)
    const media = mediaKindOf(mediaFile)
    if (!media || !kinds.includes(media) || (kind && media !== kind)) {
      setInvalid(true)
      return
    }
    setUploading(true)
    try {
      if (media === 'audio' && tools.workspace === 'canvas') await tools.onUploadMedia(mediaFile, media)
      else if (media === 'image' || media === 'video') await tools.onUploadMedia(mediaFile, media)
    } catch (error) {
      toast.error(errorText(error, t))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div role="toolbar" aria-label={workspace === 'production' ? t('production.toolbar.label') : t('canvas.title')}
      data-testid={`${workspace}-toolbar`} onMouseDown={(event) => event.stopPropagation()}
      className="nodrag absolute bottom-5 left-1/2 z-10 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1 rounded-2xl border border-border/60 bg-background/70 p-1 shadow-lg backdrop-blur-2xl">
      <ToolbarMenu label={t('production.toolbar.createCard')} icon={Plus} primary>
        {(close) => <CreateCards tools={tools} close={close} />}
      </ToolbarMenu>
      <ToolbarMenu label={t('canvas.upload')} icon={UploadSimple} trigger={uploadButton} busy={uploading}>
        {(close) => <>
          <div className={headingClass}>{t('production.toolbar.uploadLocal')}</div>
          {kinds.map((kind) => (
            <MenuRow key={kind} icon={cardIcons[kind]} label={t(`canvas.${kind}`)}
              testId={`${workspace}-upload-${kind}`} onClick={() => {
                selectedKind.current = kind
                close()
                if (!input.current) return
                input.current.accept = mediaAccept[kind]
                input.current.click()
              }} />
          ))}
        </>}
      </ToolbarMenu>
      <ToolbarMenu label={t('production.toolbar.resources')} icon={FolderOpen} trigger={resourceButton}>
        {(close) => <Resources tools={tools} close={close} openLibrary={() => setLibraryOpen(true)} />}
      </ToolbarMenu>
      <Divider />
      {(['select', 'pan'] as const).map((mode) => {
        const Icon = mode === 'select' ? Cursor : Hand
        const shortcut = mode === 'select' ? 'V' : 'H'
        const label = t(`production.toolbar.${mode}`)
        return (
          <IconTooltipButton key={mode} label={label} tooltip={`${label} · ${shortcut}`} aria-keyshortcuts={shortcut}
            size="icon" className={toolClass} aria-pressed={control.mode === mode}
            onClick={(event) => {
              control.setMode(mode)
              if (event.detail) event.currentTarget.blur()
            }}>
            <Icon className="size-[17px]" weight={control.mode === mode ? 'fill' : 'regular'} />
          </IconTooltipButton>
        )
      })}
      {tools.workspace === 'production' && <>
        <Divider />
        <ToolbarMenu label={t('production.toolbar.settings')} icon={SlidersHorizontal}>
          {() => tools.settings}
        </ToolbarMenu>
      </>}
      <input ref={input} type="file" accept={kinds.map((kind) => mediaAccept[kind]).join(',')} className="hidden"
        data-testid={`${workspace}-upload-media-input`} onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          const kind = selectedKind.current
          selectedKind.current = undefined
          event.currentTarget.value = ''
          if (file) void upload(file, kind)
        }} />
      {libraryOpen && <ProductionMediaPicker trigger={resourceButton} onImport={tools.onImportMedia} onClose={() => setLibraryOpen(false)} />}
      <AlertDialog open={invalid} onOpenChange={setInvalid}>
        <AlertDialogContent finalFocus={uploadButton}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('production.media.invalidFileType')}</AlertDialogTitle>
            <AlertDialogDescription>{workspace === 'production' ? t('production.media.supportedFileTypes') : kinds.map((kind) => t(`canvas.${kind}`)).join(' / ')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel variant="default">{t('common.confirm')}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
