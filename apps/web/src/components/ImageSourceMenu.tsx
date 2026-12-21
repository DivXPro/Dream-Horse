import { useRef, type ReactElement, type ReactNode } from 'react'
import { FolderOpen, UploadSimple } from '@phosphor-icons/react'
import { toast } from 'sonner'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'

const imageFormats = ['image/png', 'image/jpeg', 'image/webp']

export function ImageSourceMenu({
  trigger, tooltip, side = 'bottom', disabled = false, uploadDisabled = false, multiple = false, allowAnyImage = false,
  onOpenChange, onSelectResources, onSelectFiles, children,
}: {
  trigger: ReactElement
  tooltip?: string
  side?: 'top' | 'bottom'
  disabled?: boolean
  uploadDisabled?: boolean
  multiple?: boolean
  allowAnyImage?: boolean
  onOpenChange?(open: boolean): void
  onSelectResources(): void
  onSelectFiles(files: File[]): void
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const cannotUpload = disabled || uploadDisabled
  const menuTrigger = <DropdownMenuTrigger disabled={disabled} render={trigger} />
  return (
    <DropdownMenu onOpenChange={(open) => onOpenChange?.(open)}>
      {tooltip ? (
        <Tooltip delay={150}>
          <TooltipTrigger render={menuTrigger} />
          <TooltipContent side="top">{tooltip}</TooltipContent>
        </Tooltip>
      ) : menuTrigger}
      <DropdownMenuContent side={side} className="w-max" data-dl-image-source-menu="">
        <DropdownMenuItem onClick={onSelectResources}>
          <FolderOpen aria-hidden />
          {t('imageReferences.selectResources')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={cannotUpload} onClick={() => input.current?.click()}>
          <UploadSimple aria-hidden />
          {t('imageReferences.uploadAttachment')}
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
      <input
        ref={input}
        type="file"
        accept={allowAnyImage ? 'image/*' : imageFormats.join(',')}
        multiple={multiple}
        disabled={cannotUpload}
        hidden
        aria-label={t('imageReferences.uploadChoose')}
        onChange={({ currentTarget }) => {
          const files = Array.from(currentTarget.files ?? [])
          currentTarget.value = ''
          if (cannotUpload) return
          const supported = files.filter((file) => allowAnyImage ? file.type.startsWith('image/') : imageFormats.includes(file.type))
          if (supported.length < files.length) toast.error(t('imageReferences.uploadUnsupported'))
          if (supported.length) onSelectFiles(supported)
        }}
      />
    </DropdownMenu>
  )
}
