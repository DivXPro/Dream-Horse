import { useEffect, useState } from 'react'
import { CaretLeft, CaretRight, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button.js'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog.js'
import { Input } from '../components/ui/input.js'
import { AgentAvatar } from './AgentAvatar.js'
import { agentDisplayName, AGENT_AVATAR_IDS, DEFAULT_AGENT_PROFILE } from './profile.js'
import type { AgentProfile } from './profile.js'

export function AgentProfileDialog({ open, profile, onOpenChange, onSave }: {
  open: boolean
  profile: AgentProfile
  onOpenChange: (open: boolean) => void
  onSave: (profile: AgentProfile) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const defaultName = agentDisplayName(DEFAULT_AGENT_PROFILE.name, i18n.language)
  const [draft, setDraft] = useState(profile)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (open) setDraft({ ...profile, name: agentDisplayName(profile.name, i18n.language) })
  }, [open, profile, i18n.language])
  const index = AGENT_AVATAR_IDS.indexOf(draft.avatarId)
  const cycle = (offset: number) => setDraft((current) => ({
    ...current,
    avatarId: AGENT_AVATAR_IDS[(AGENT_AVATAR_IDS.indexOf(current.avatarId) + offset + AGENT_AVATAR_IDS.length) % AGENT_AVATAR_IDS.length]!,
  }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[min(680px,calc(100vw-2rem))] max-w-none gap-4 overflow-y-auto rounded-2xl p-5 sm:gap-6 sm:p-8" overlayClassName="bg-black/60">
        <DialogClose variant="ghost" size="icon" aria-label={t('common.close')} className="absolute top-4 right-4 rounded-full"><X /></DialogClose>
        <div className="text-center"><DialogTitle className="text-xl">{t('agent.profile.title')}</DialogTitle></div>
        <DialogDescription className="sr-only">{t('agent.profile.description')}</DialogDescription>
        <div className="flex items-center justify-center gap-6 sm:gap-12">
          <Button variant="ghost" size="icon" className="rounded-full" aria-label={t('agent.profile.previous')} onClick={() => cycle(-1)}><CaretLeft /></Button>
          <div data-avatar-surface="unframed" className="size-36 shrink-0 sm:size-44"><AgentAvatar profile={draft} testId="agent-profile-preview" /></div>
          <Button variant="ghost" size="icon" className="rounded-full" aria-label={t('agent.profile.next')} onClick={() => cycle(1)}><CaretRight /></Button>
        </div>
        <Input aria-label={t('agent.profile.nameLabel')} value={draft.name} maxLength={40} placeholder={t('agent.profile.namePlaceholder')} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} className="mx-auto h-11 max-w-sm rounded-full px-5 text-center" />
        <div className="rounded-xl bg-muted/50 p-2 sm:p-3">
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-8 sm:gap-3">
            {AGENT_AVATAR_IDS.map((avatarId, avatarIndex) => (
              <Button key={avatarId} variant="ghost" aria-label={t('agent.profile.selectAvatar', { number: avatarIndex + 1 })} aria-pressed={draft.avatarId === avatarId} onClick={() => setDraft((current) => ({ ...current, avatarId }))} className={cn('aspect-square h-auto rounded-lg border-2 p-1 hover:bg-muted', draft.avatarId === avatarId ? 'border-primary' : 'border-transparent')}>
                <AgentAvatar profile={{ ...draft, avatarId }} />
              </Button>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={saving} onClick={() => setDraft({ ...DEFAULT_AGENT_PROFILE, name: defaultName })}>{t('agent.profile.reset')}</Button>
          <Button disabled={saving || !draft.name.trim()} onClick={async () => {
            setSaving(true)
            const name = draft.name.trim()
            try { await onSave({ name: name === defaultName ? DEFAULT_AGENT_PROFILE.name : name, avatarId: draft.avatarId }); onOpenChange(false) }
            catch { toast.error(t('agent.profile.saveFailed')) }
            finally { setSaving(false) }
          }}>{saving ? t('agent.profile.saving') : t('agent.profile.done')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
