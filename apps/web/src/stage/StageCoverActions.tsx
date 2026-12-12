import { useState } from 'react'
import { ImageSquare, LockSimpleOpen, SpinnerGap } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n'
import type { createSceneCover } from './sceneCover.js'

export function StageCoverActions({ cover }: { cover: ReturnType<typeof createSceneCover> }) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [locked, setLocked] = useState(cover.locked)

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
    <>
      <button type="button" className="cs-toolbar-button cs-tooltip-trigger" aria-label={label}
        disabled={pending} onClick={() => void save(true)}>
        {pending ? <SpinnerGap className="animate-spin" size={18} /> : <ImageSquare size={18} weight={locked ? 'fill' : 'regular'} />}
        <span className="tip">{label}</span>
      </button>
      {locked && (
        <button type="button" className="cs-toolbar-button cs-tooltip-trigger" aria-label={unlock}
          disabled={pending} onClick={() => void save(false)}>
          <LockSimpleOpen size={18} />
          <span className="tip">{unlock}</span>
        </button>
      )}
    </>
  )
}
