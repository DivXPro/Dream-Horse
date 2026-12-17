import { useLayoutEffect, useState } from 'react'
import { ImageSquare, LockSimpleOpen, SpinnerGap } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { createSceneCover } from './sceneCover.js'

export function StageCoverActions({ cover }: { cover: ReturnType<typeof createSceneCover> }) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [locked, setLocked] = useState(cover.locked)
  useLayoutEffect(() => cover.prepareExit, [cover])

  async function save(pin: boolean) {
    setPending(true)
    try {
      await cover.setCover(pin)
      setLocked(cover.locked())
      toast.success(t(pin ? 'stage.editor.coverPinned' : 'stage.editor.coverAutomatic'))
    } catch {
      toast.error(t('stage.editor.coverFailed'))
    } finally {
      setPending(false)
    }
  }

  const label = t('stage.editor.setCover')
  const unlock = t('stage.editor.unlockCover')
  return (
    <DropdownMenu>
      <Tooltip delay={150}>
        <TooltipTrigger render={
          <DropdownMenuTrigger data-stage-cover className="cs-toolbar-button" aria-label={label} disabled={pending} />
        }>
          {pending ? <SpinnerGap className="animate-spin" size={18} /> : <ImageSquare size={18} weight={locked ? 'fill' : 'regular'} />}
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="center" className="w-10 min-w-0">
        <DropdownMenuItem className="justify-center p-2" aria-label={label} title={label} onClick={() => void save(true)}>
          <ImageSquare size={18} />
        </DropdownMenuItem>
        <DropdownMenuItem className="justify-center p-2" aria-label={unlock} title={unlock} disabled={!locked} onClick={() => void save(false)}>
          <LockSimpleOpen size={18} />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
