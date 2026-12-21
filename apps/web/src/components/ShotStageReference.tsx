import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { useAppRuntime } from '../runtime.js'

export function ShotStageReference({ assetId, open, onOpenChange, onChange }: {
  assetId: string | undefined
  open: boolean
  onOpenChange(open: boolean): void
  onChange(assetId: string | undefined): void
}) {
  const { t } = useTranslation()
  const { assetStore, session } = useAppRuntime()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const label = t('storyboard.card.stageReference')
  const stills = new Map<string, string>()
  if (open) {
    const snapshot = session.exportSnapshot()
    for (const shot of [...Object.values(snapshot.shots ?? {}), ...Object.values(snapshot.productionShots ?? {})]) {
      if (shot.stageReferenceAssetId) {
        stills.set(shot.stageReferenceAssetId, t('agent.resources.shotLabel', { order: shot.order + 1 }))
      }
    }
    for (const roll of Object.values(snapshot.productionRolls ?? {})) {
      for (const node of roll.imageNodes ?? []) {
        if (node.sourceStageId && node.imageAssetId) stills.set(node.imageAssetId, node.name ?? label)
      }
    }
  }

  const choose = (next: string | undefined) => {
    onChange(next)
    onOpenChange(false)
  }
  const upload = async (file: File) => {
    setBusy(true)
    setError(undefined)
    try {
      choose((await assetStore.upload(file, 'production_image')).assetId)
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return
      onOpenChange(next)
      setError(undefined)
    }}>
      <DialogContent className="nodrag nowheel max-h-[85dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        {assetId && <img src={assetStore.url(assetId)} alt={label} className="max-h-56 w-full rounded-lg object-contain" />}
        {stills.size > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {[...stills].map(([id, name]) => (
              <Button key={id} variant="outline" disabled={busy} aria-pressed={id === assetId}
                className="flex h-auto min-w-0 flex-col overflow-hidden p-1.5" onClick={() => choose(id)}>
                <img src={assetStore.url(id)} alt="" className="aspect-video w-full rounded-sm object-cover" loading="lazy" />
                <span className="w-full truncate">{name}</span>
              </Button>
            ))}
          </div>
        )}
        <input ref={input} type="file" accept="image/*" hidden data-testid="shot-stage-reference-upload" onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void upload(file)
        }} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {assetId && <Button variant="outline" disabled={busy} onClick={() => choose(undefined)}>{t('storyboard.card.removeImage')}</Button>}
          <DialogClose render={<Button variant="outline" disabled={busy} />}>{t('common.cancel')}</DialogClose>
          <Button disabled={busy} onClick={() => input.current?.click()}>{t('storyboard.card.uploadImage')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
