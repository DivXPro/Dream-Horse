import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Palette, Plus } from '@phosphor-icons/react'
import { ART_STYLE_PROMPT_LIMIT, artStyleDisplayName } from '@dreamloom/script-core'
import type { ArtStyle, ArtStyleInput } from '@dreamloom/script-core'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { getArtStyles, patchArtStyle, saveArtStyle } from '../production/art-styles.js'
import { artStyleImageUrl } from '../production/style-references.js'

const imageTypes = ['image/png', 'image/jpeg', 'image/webp']
const maxReferenceBytes = 280 * 1024

function ArtStyleEditor({
  style, onClose, onSaved,
}: { style: ArtStyle | null; onClose(): void; onSaved(style: ArtStyle): void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ArtStyleInput>(() => ({
    name: style?.name ?? '',
    description: style?.description ?? '',
    film: style?.film ?? '',
    imagePrompt: style?.imagePrompt ?? '',
    videoPrompt: style?.videoPrompt ?? '',
    referenceImage: style?.referenceImage ?? null,
  }))
  const [error, setError] = useState<string | null>(null)
  const [readingReference, setReadingReference] = useState(false)
  const [saving, setSaving] = useState(false)
  const imageUrl = artStyleImageUrl(draft.referenceImage)

  function changeReference(file: File) {
    if (!imageTypes.includes(file.type) || file.size === 0 || file.size > maxReferenceBytes) {
      setError(t('artStyles:referenceLimit'))
      return
    }
    setError(null)
    setReadingReference(true)
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setDraft((current) => ({ ...current, referenceImage: reader.result as string }))
    }
    reader.onerror = () => setError(t('common.error'))
    reader.onloadend = () => setReadingReference(false)
    reader.readAsDataURL(file)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || readingReference) return
    setSaving(true)
    setError(null)
    try {
      onSaved(style ? await patchArtStyle(style.id, draft) : await saveArtStyle(draft))
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving && !readingReference) onClose() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(style ? 'artStyles:edit' : 'artStyles:create')}</DialogTitle>
          <DialogDescription>{t('artStyles:editorHelp')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <fieldset disabled={saving || readingReference} className="space-y-3">
            <label className="grid gap-1.5 text-sm font-medium">
              {t('artStyles:name')}
              <Input value={draft.name} maxLength={100} required
                onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-medium">
                {t('artStyles:description')}
                <Input value={draft.description} maxLength={500}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                {t('artStyles:film')}
                <Input value={draft.film} maxLength={160}
                  onChange={(event) => setDraft({ ...draft, film: event.target.value })} />
              </label>
            </div>
            {(['imagePrompt', 'videoPrompt'] as const).map((field) => (
              <label key={field} className="grid gap-1.5 text-sm font-medium">
                {t(`artStyles:${field}`)}
                <Textarea value={draft[field]} maxLength={ART_STYLE_PROMPT_LIMIT} required
                  className="min-h-20 font-normal"
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} />
              </label>
            ))}
            <div className="flex items-end gap-3">
              {imageUrl && <img src={imageUrl} alt="" className="h-12 w-20 rounded-md object-cover" />}
              <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium">
                {t('artStyles:reference')}
                <Input type="file" accept={imageTypes.join(',')} aria-describedby="art-style-reference-limit"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) changeReference(file)
                    event.target.value = ''
                  }} />
              </label>
              {imageUrl && <Button variant="ghost" type="button"
                onClick={() => setDraft({ ...draft, referenceImage: null })}>{t('common.clear')}</Button>}
            </div>
            <p id="art-style-reference-limit" className="text-xs text-muted-foreground">{t('artStyles:referenceLimit')}</p>
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" type="button" onClick={onClose} disabled={saving || readingReference}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving || readingReference || !draft.name.trim() ||
              !draft.imagePrompt.trim() || !draft.videoPrompt.trim()}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ArtStylesPanel({ onChange }: { onChange?: (() => void) | undefined }) {
  const { t, i18n } = useTranslation()
  const [styles, setStyles] = useState<ArtStyle[] | null>(null)
  const [editing, setEditing] = useState<ArtStyle | 'new' | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    void getArtStyles().then(
      (items) => { if (!cancelled) setStyles(items) },
      (cause: unknown) => { if (!cancelled) setError(errorText(cause, t)) },
    )
    return () => { cancelled = true }
  }, [loadAttempt, t])

  const applySaved = (style: ArtStyle) => {
    setStyles((current) => current?.some(({ id }) => id === style.id)
      ? current.map((previous) => previous.id === style.id ? style : previous)
      : [...(current ?? []), style])
    setEditing(null)
    onChange?.()
  }

  async function toggleArchive(style: ArtStyle) {
    setUpdatingId(style.id)
    setError(null)
    try {
      applySaved(await patchArtStyle(style.id, { archived: !style.archived }))
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setUpdatingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {styles && <div className="flex justify-end">
        <Button size="sm" onClick={() => { setError(null); setEditing('new') }} disabled={updatingId !== null}>
          <Plus />{t('artStyles:create')}
        </Button>
      </div>}
      {error && (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{error}</p>
          {!styles && <Button size="sm" variant="outline" onClick={() => {
            setError(null)
            setLoadAttempt((attempt) => attempt + 1)
          }}>{t('common.retry')}</Button>}
        </div>
      )}
      {!styles && !error && <p role="status" className="text-sm text-muted-foreground">{t('common.loading')}</p>}
      {styles && <ul className="divide-y rounded-xl border bg-card">
        {styles.map((style) => {
          const imageUrl = artStyleImageUrl(style.referenceImage)
          const name = artStyleDisplayName(style, i18n.language)
          return (
            <li key={style.id} className="flex flex-wrap items-center gap-3 p-3">
              {imageUrl ? <img src={imageUrl} alt="" loading="lazy" className="h-12 w-20 rounded-md object-cover" /> : (
                <span aria-hidden="true" className="grid h-12 w-20 place-items-center rounded-md bg-muted text-muted-foreground"><Palette /></span>
              )}
              <div className="min-w-24 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-words text-sm font-medium">{name}</span>
                  {style.archived && <Badge variant="outline">{t('artStyles:archived')}</Badge>}
                </div>
                {style.description && <p className="line-clamp-2 text-xs text-muted-foreground">{style.description}</p>}
              </div>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" aria-label={t('artStyles:editName', { name })}
                  onClick={() => { setError(null); setEditing(style) }} disabled={updatingId !== null}>{t('common.edit')}</Button>
                <Button size="sm" variant="ghost" aria-label={t(style.archived ? 'artStyles:restoreName' : 'artStyles:archiveName', { name })}
                  disabled={updatingId !== null} onClick={() => void toggleArchive(style)}>
                  {t(style.archived ? 'artStyles:restore' : 'artStyles:archive')}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>}
      {editing && <ArtStyleEditor style={editing === 'new' ? null : editing}
        onClose={() => setEditing(null)} onSaved={applySaved} />}
    </div>
  )
}
