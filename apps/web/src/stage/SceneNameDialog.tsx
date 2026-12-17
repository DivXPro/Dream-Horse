import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'

type NameDialogProps = {
  title: string
  description?: string
  nameLabel?: string
  initialName?: string
  submitLabel: string
  onClose: () => void
  onSubmit: (name: string) => Promise<void>
}

const sceneNameMaxLength = 120

export function SceneNameDialog({
  title,
  description,
  nameLabel,
  initialName = '',
  submitLabel,
  onClose,
  onSubmit,
}: NameDialogProps) {
  const { t } = useTranslation()
  const inputId = useId()
  const [name, setName] = useState(initialName)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!trimmed || pending) return
    setPending(true)
    setError(null)
    try {
      await onSubmit(trimmed)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? errorText(cause, t) : t('stage.operationFailed'))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <div className="grid gap-2 py-5">
            <label htmlFor={inputId} className="text-sm font-medium">{nameLabel ?? t('stage.views.drama.nameLabel')}</label>
            <Input
              id={inputId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={sceneNameMaxLength}
              autoFocus
              placeholder={nameLabel ? undefined : t('stage.views.drama.namePlaceholder')}
              {...NO_SUGGESTIONS}
            />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={!trimmed || pending}>
              {pending ? t(nameLabel ? 'common.loading' : 'stage.views.drama.submitting') : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
