import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import {
  ArrowsClockwise,
  Check,
  Image,
  Plus,
  Trash,
  UploadSimple,
  User,
  UsersThree,
  X,
} from '@phosphor-icons/react'
import {
  CHARACTER_COLOR_PRESETS,
  CHARACTER_GENDER_OPTIONS,
  DEFAULT_CHARACTER_COLOR,
  computeDramaEntityStats,
  createId,
} from '@dreamloom/script-core'
import type { Character, CharacterGender, CharacterId, EntityRelation } from '@dreamloom/script-core'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { lookFromCharacter } from '../entities/looks.js'
import type { CharacterLookClient, CharacterLookDto } from '../entities/looks.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { CharacterVoice } from './CharacterVoice.js'
import { ImageArea } from './ImageArea.js'
import { avatarPrompt, stylingPrompt } from './entityPrompts.js'

const GENDER_UNSET = 'unset'

type ConfirmAction = 'character' | 'look' | 'three-view' | 'generate-three-view' | null

export type CharacterEditorDialogProps = {
  entityId?: CharacterId
  isNew?: boolean
  initialName?: string
  open: boolean
  onOpenChange(open: boolean): void
  onSaved?: (entityId: CharacterId) => void
  lookClient?: CharacterLookClient
}

function Field({ label, htmlFor, children, className }: {
  label: string
  htmlFor?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  )
}

function SectionHeading({ title, detail, action }: {
  title: string
  detail?: string
  action?: ReactNode
}) {
  return (
    <div className="flex min-h-7 items-center gap-3">
      <h2 className="shrink-0 text-sm font-medium">{title}</h2>
      {detail && <span className="ml-auto text-xs text-muted-foreground">{detail}</span>}
      {action}
    </div>
  )
}

function uploadInput(
  id: string,
  label: string,
  onChange: (event: ChangeEvent<HTMLInputElement>) => void,
) {
  return (
    <>
      <input id={id} data-testid={id} aria-hidden="true" tabIndex={-1} type="file" accept="image/*" className="sr-only" onChange={onChange} />
      <label htmlFor={id} role="button" tabIndex={0} aria-label={label} onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          document.getElementById(id)?.click()
        }
      }} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <UploadSimple className="size-3.5" />
        {label}
      </label>
    </>
  )
}

export function CharacterEditorDialog({
  entityId,
  isNew = false,
  initialName,
  open,
  onOpenChange,
  onSaved,
  lookClient: lookClientProp,
}: CharacterEditorDialogProps) {
  const { dramaId, session, entityStore, assetStore, imageGen, characterLooks } = useAppRuntime()
  const lookClient = lookClientProp ?? characterLooks
  const { t } = useTranslation()
  const newIdRef = useRef(entityId ?? createId('character'))
  const characterId = (entityId ?? newIdRef.current) as CharacterId
  const [version, setVersion] = useState(0)
  const [name, setName] = useState('')
  const [color, setColor] = useState(DEFAULT_CHARACTER_COLOR)
  const [bio, setBio] = useState('')
  const [appearance, setAppearance] = useState('')
  const [gender, setGender] = useState<CharacterGender | typeof GENDER_UNSET>(GENDER_UNSET)
  const [age, setAge] = useState('')
  const [occupation, setOccupation] = useState('')
  const [looks, setLooks] = useState<CharacterLookDto[]>([])
  const [selectedLookId, setSelectedLookId] = useState('')
  const [lookName, setLookName] = useState('')
  const [lookNote, setLookNote] = useState('')
  const [relationTo, setRelationTo] = useState<string | null>(null)
  const [relationLabel, setRelationLabel] = useState('')
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [dirtyLooks, setDirtyLooks] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const imageGenJobs = useImageGenJobs(imageGen ?? null)

  useEffect(() => {
    const bump = () => setVersion((current) => current + 1)
    const stopEntities = entityStore.subscribe(bump)
    const stopSession = session.subscribe(bump)
    return () => { stopEntities(); stopSession() }
  }, [entityStore, session])

  const character = isNew ? undefined : entityStore.getCharacter(characterId)
  const currentLook = looks.find((item) => item.id === selectedLookId)
  const frontAsset = currentLook?.assets.find((asset) => asset.role === 'reference')
  const threeViewAsset = currentLook?.assets.find((asset) => asset.role === 'three_view')
  const frontUrl = frontAsset ? assetStore.url(frontAsset.assetId) : null
  const threeViewUrl = threeViewAsset ? assetStore.url(threeViewAsset.assetId) : null
  const avatarUrl = character?.avatarAssetId ? assetStore.url(character.avatarAssetId) : null
  const lookState = imageGenJobs.stateForRef(`${characterId}:look:${selectedLookId}`)
  const avatarState = imageGenJobs.stateForRef(characterId)
  const generating = Boolean(lookState.activeJob)
  const lookClientRef = useRef(lookClient)
  lookClientRef.current = lookClient
  const dirtyLooksRef = useRef(dirtyLooks)
  dirtyLooksRef.current = dirtyLooks

  useEffect(() => {
    if (!open) return
    const initial = isNew ? undefined : entityStore.getCharacter(characterId)
    setName(initial?.name ?? initialName ?? '')
    setColor(initial?.color ?? CHARACTER_COLOR_PRESETS[0]?.name ?? DEFAULT_CHARACTER_COLOR)
    setBio(initial?.bio ?? '')
    setAppearance(initial?.appearance ?? '')
    setGender(initial?.gender ?? GENDER_UNSET)
    setAge(initial?.age !== undefined ? String(initial.age) : '')
    setOccupation(initial?.occupation ?? '')
    setRelationTo(null)
    setRelationLabel('')
    setConfirmAction(null)
    setDirtyLooks(new Set())
    setError(null)
    if (!initial) {
      setLooks([])
      setSelectedLookId('')
      setLookName('')
      setLookNote('')
      return
    }
    let cancelled = false
    void (async () => {
      let items = lookClient ? await lookClient.list(characterId) : []
      if (items.length === 0) items = [lookFromCharacter(initial, dramaId)]
      if (cancelled) return
      setLooks(items)
      const selected = items.find((item) => item.isDefault) ?? items[0]!
      setSelectedLookId(selected.id)
      setLookName(selected.name)
      setLookNote(selected.stylingNote ?? '')
    })().catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => { cancelled = true }
  }, [open, characterId, isNew, initialName, entityStore, lookClient, dramaId])

  const succeededJobId = lookState.succeededJobId
  useEffect(() => {
    if (!open || !succeededJobId || !currentLook) return
    const lookId = currentLook.id
    let cancelled = false
    const timer = window.setTimeout(() => {
      void lookClientRef.current?.list(characterId).then((items) => {
        if (cancelled) return
        const serverLook = items.find((item) => item.id === lookId)
        if (!serverLook) return
        setLooks((previous) => previous.map((look) => look.id === lookId ? {
          ...(dirtyLooksRef.current.has(lookId) ? look : serverLook),
          assets: serverLook.assets,
          isDefault: serverLook.isDefault,
        } : look))
        if (!dirtyLooksRef.current.has(lookId)) {
          setLookName(serverLook.name)
          setLookNote(serverLook.stylingNote ?? '')
        }
        setDirtyLooks((previous) => new Set(previous).add(lookId))
      }).catch(() => {})
    }, 400)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [open, succeededJobId, characterId, currentLook?.id])

  const peers = entityStore.getCharacters().filter((peer) => peer.id !== characterId)
  const relations = entityStore.getCharacterRelations().filter((relation) => relation.fromId === characterId)
  const sceneCount = useMemo(
    () => computeDramaEntityStats(session).characters.get(characterId)?.scenes.length ?? 0,
    [session, characterId, version],
  )
  const genderItems = [
    { value: GENDER_UNSET, label: t('entity.drawer.genderUnset') },
    ...CHARACTER_GENDER_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) })),
  ]

  const updateLook = (lookId: string, update: (look: CharacterLookDto) => CharacterLookDto) => {
    setLooks((previous) => previous.map((look) => look.id === lookId ? update(look) : look))
    setDirtyLooks((previous) => new Set(previous).add(lookId))
  }
  const changeLookAsset = (role: 'reference' | 'three_view', assetId?: string) => {
    if (!currentLook) return
    const reference = role === 'reference' ? assetId : frontAsset?.assetId
    const threeView = role === 'three_view' ? assetId : threeViewAsset?.assetId
    changeLookAssets(reference, threeView)
  }
  const changeLookAssets = (reference?: string, threeView?: string) => {
    if (!currentLook) return
    const assets = [
      ...(reference ? [{ assetId: reference, role: 'reference' as const, sortOrder: 0 }] : []),
      ...(threeView ? [{ assetId: threeView, role: 'three_view' as const, sortOrder: 1 }] : []),
    ]
    updateLook(currentLook.id, (look) => ({ ...look, assets }))
  }

  const uploadImage = async (file: File, target: 'avatar' | 'front' | 'three-view') => {
    if (!currentLook && target !== 'avatar') return
    setUploading(true)
    setError(null)
    try {
      const { assetId } = await assetStore.upload(file, target === 'avatar' ? 'character_avatar' : 'character_styling')
      if (target === 'avatar') {
        const current = entityStore.getCharacter(characterId)
        if (current) entityStore.upsertCharacter({ ...current, avatarAssetId: assetId })
      } else {
        const next = target === 'front'
          ? { reference: assetId, threeView: undefined }
          : { reference: frontAsset?.assetId, threeView: assetId }
        changeLookAssets(next.reference, next.threeView)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setUploading(false)
    }
  }
  const imageUpload = (target: 'avatar' | 'front' | 'three-view') => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) void uploadImage(file, target)
    event.target.value = ''
  }

  const characterForPrompt = (): Character => ({
    ...(character ?? { id: characterId, color, createdAt: Date.now() }),
    name: name.trim() || t('entity.drawer.unnamed.character'),
    bio,
    appearance,
    stylingNote: lookNote,
  })
  const generate = async (target: 'avatar' | 'front' | 'three-view') => {
    if (!imageGen || (target !== 'avatar' && !currentLook)) return
    const promptCharacter = characterForPrompt()
    const reference = target === 'avatar' ? undefined : target === 'front' ? character?.avatarAssetId : frontAsset?.assetId
    if (target !== 'avatar' && !reference) return
    setError(null)
    try {
      await imageGenJobs.createJob({
        prompt: target === 'avatar' ? avatarPrompt(promptCharacter) : stylingPrompt(promptCharacter, target === 'three-view'),
        ...(target !== 'avatar' ? { mode: 'image_to_image' as const, referenceAssetIds: [reference!] } : {}),
        targetAssetType: target === 'avatar' ? 'character_avatar' : 'character_styling',
        refId: target === 'avatar' ? characterId : `${characterId}:look:${currentLook!.id}`,
        binding: target === 'avatar'
          ? { entity: 'character', entityId: characterId, field: 'avatarAssetId' }
          : {
              entity: 'character',
              entityId: characterId,
              field: target === 'front' ? 'stylingAssetId' : 'stylingThreeViewAssetId',
              lookId: currentLook!.id,
            },
        size: target === 'three-view' ? { width: 1536, height: 1024 } : { width: 1024, height: 1024 },
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  const selectLook = (look: CharacterLookDto) => {
    if (currentLook && currentLook.id !== look.id) {
      const draft = {
        ...currentLook,
        name: lookName.trim() || t('entity.characterEditor.unnamedLook'),
        stylingNote: lookNote.trim() || null,
      }
      setLooks((previous) => previous.map((item) => item.id === currentLook.id ? draft : item))
      setDirtyLooks((previous) => new Set(previous).add(currentLook.id))
    }
    setSelectedLookId(look.id)
    setLookName(look.name)
    setLookNote(look.stylingNote ?? '')
  }
  const addLook = () => {
    if (!character) return
    const now = Date.now()
    const next: CharacterLookDto = {
      id: createId('look'), dramaId, characterId, name: t('entity.characterEditor.newLook'),
      stylingNote: null, isDefault: false, assets: [], createdAt: now, updatedAt: now,
    }
    setLooks((previous) => [...previous, next])
    setDirtyLooks((previous) => new Set(previous).add(next.id))
    selectLook(next)
  }

  const save = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    const current = entityStore.getCharacter(characterId)
    const draft: Character = {
      ...(current ?? { id: characterId, name: '', color, createdAt: Date.now() }),
      name: name.trim() || current?.name || t('entity.drawer.unnamed.character'),
      color: color || DEFAULT_CHARACTER_COLOR,
    }
    if (bio.trim()) draft.bio = bio
    else delete draft.bio
    if (appearance.trim()) draft.appearance = appearance
    else delete draft.appearance
    if (gender === GENDER_UNSET) delete draft.gender
    else draft.gender = gender
    const parsedAge = age.trim() ? Number(age) : undefined
    if (parsedAge !== undefined && Number.isFinite(parsedAge)) draft.age = parsedAge
    else delete draft.age
    if (occupation.trim()) draft.occupation = occupation.trim()
    else delete draft.occupation
    const draftLook = currentLook ? {
      ...currentLook,
      name: lookName.trim() || t('entity.characterEditor.unnamedLook'),
      stylingNote: lookNote.trim() || null,
    } : undefined
    const draftFront = draftLook?.assets.find((asset) => asset.role === 'reference')
    const draftThreeView = draftLook?.assets.find((asset) => asset.role === 'three_view')
    if (draftLook?.isDefault) {
      if (draftLook.stylingNote) draft.stylingNote = draftLook.stylingNote
      else delete draft.stylingNote
      if (draftFront) draft.stylingAssetId = draftFront.assetId
      else delete draft.stylingAssetId
      if (draftThreeView) draft.stylingThreeViewAssetId = draftThreeView.assetId
      else delete draft.stylingThreeViewAssetId
    }
    try {
      if (lookClient && !isNew) {
        entityStore.upsertCharacter(draft)
        await entityStore.flushWrites()
        const savedLooks: CharacterLookDto[] = []
        for (const look of looks) {
          const nextLook = look.id === selectedLookId ? draftLook! : look
          const unchanged = nextLook.name === look.name && nextLook.stylingNote === look.stylingNote
          if (!dirtyLooks.has(look.id) && (look.id !== selectedLookId || unchanged)) {
            savedLooks.push(look)
            continue
          }
          savedLooks.push(await lookClient.upsert(characterId, nextLook))
        }
        setLooks(savedLooks)
        setDirtyLooks(new Set())
      }
      if (isNew || !lookClient) {
        entityStore.upsertCharacter(draft)
        await entityStore.flushWrites()
        if (lookClient && draftLook) await lookClient.upsert(characterId, draftLook)
      }
      await entityStore.refresh(['characters'])
      onSaved?.(characterId)
      onOpenChange(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSaving(false)
    }
  }

  const addRelation = () => {
    if (!relationTo || !relationLabel.trim()) return
    const relation: EntityRelation = {
      id: createId('relation'), fromId: characterId, toId: relationTo,
      label: relationLabel.trim(), createdAt: Date.now(),
    }
    entityStore.upsertCharacterRelation(relation)
    setRelationTo(null)
    setRelationLabel('')
  }
  const confirm = async () => {
    const action = confirmAction
    setConfirmAction(null)
    if (action === 'character') {
      if (!isNew) entityStore.deleteCharacter(characterId)
      onOpenChange(false)
      return
    }
    if (action === 'three-view') {
      changeLookAsset('three_view')
      return
    }
    if (action === 'generate-three-view') {
      await generate('three-view')
      return
    }
    if (action === 'look' && currentLook && looks.length > 1) {
      try {
        for (const look of looks) {
          if (look.id !== currentLook.id && dirtyLooks.has(look.id)) {
            await lookClient?.upsert(characterId, look)
          }
        }
        if (lookClient && !dirtyLooks.has(currentLook.id)) await lookClient.delete(characterId, currentLook.id)
        const remaining = looks.filter((look) => look.id !== currentLook.id).map((look, index) =>
          currentLook.isDefault && index === 0 ? { ...look, isDefault: true } : look)
        setLooks(remaining)
        selectLook(remaining[0]!)
        setDirtyLooks((previous) => {
          const next = new Set(previous)
          next.delete(currentLook.id)
          if (currentLook.isDefault) next.add(remaining[0]!.id)
          return next
        })
        await lookClient?.list(characterId)
        await entityStore.refresh(['characters'])
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
  }

  const confirmationCopy = confirmAction === 'character'
    ? {
        title: isNew ? t('entity.drawer.cancelCreateTitle') : t('entity.drawer.deleteTitle.character'),
        detail: isNew ? t('entity.drawer.cancelCreateDetail') : sceneCount > 0
          ? t('entity.drawer.deleteWithScenes.character', { sceneCount })
          : t('entity.drawer.deleteConfirm.character'),
      }
    : confirmAction === 'look'
      ? { title: t('entity.characterEditor.deleteLookTitle'), detail: t('entity.characterEditor.deleteLookDetail') }
      : confirmAction === 'three-view'
        ? { title: t('entity.cardGrid.deleteThreeView'), detail: t('entity.cardGrid.deleteThreeViewTitle') }
        : {
            title: threeViewAsset ? t('entity.cardGrid.confirmThreeViewRegen') : t('entity.cardGrid.confirmThreeViewGenerate'),
            detail: threeViewAsset ? t('entity.cardGrid.threeViewRegenDetail') : t('entity.cardGrid.threeViewGenerateDetail'),
          }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal={confirmAction !== null}>
        <DialogContent
          data-testid="character-editor-dialog"
          data-dl-mention-aux=""
          className="flex h-[min(940px,calc(100dvh-48px))] w-[min(1460px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0 shadow-2xl"
        >
          <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-border/50 px-5">
            <UsersThree className="size-5 text-muted-foreground" />
            <div className="min-w-0">
              <DialogTitle className="truncate text-base">{isNew ? t('entity.drawer.newTitle.character') : t('entity.characterEditor.title')}</DialogTitle>
              <DialogDescription className="mt-0.5 text-xs">{t('entity.characterEditor.subtitle')}</DialogDescription>
            </div>
            <Button variant="destructive" size="sm" className="ml-auto" onClick={() => setConfirmAction('character')}>
              <Trash />{t('common.delete')}
            </Button>
            <Button size="sm" disabled={saving || (!isNew && !currentLook)} onClick={() => void save()}>
              <Check />{saving ? t('common.loading') : t('common.save')}
            </Button>
            <DialogClose size="icon" variant="ghost" aria-label={t('common.close')}><X /></DialogClose>
          </header>
          {error && <p role="alert" className="shrink-0 bg-destructive/10 px-5 py-2 text-xs text-destructive">{error}</p>}
          <div data-testid="character-editor-columns" className="grid min-h-0 flex-1 grid-cols-1 overflow-auto md:grid-cols-[260px_minmax(0,1fr)_minmax(0,1fr)] md:overflow-hidden xl:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)]">
            <aside data-testid="character-editor-profile" className="min-h-0 space-y-5 overflow-y-auto bg-muted/15 p-5 md:p-6">
              <div className="flex items-end gap-2">
                <Field label={t('entity.drawer.nameLabel.character')} htmlFor="character-editor-name" className="flex-1">
                  <Input id="character-editor-name" value={name} onChange={(event) => setName(event.target.value)} className="h-10 px-0 text-xl font-semibold" />
                </Field>
              </div>
              <div role="group" aria-label={t('entity.drawer.characterColor')} className="flex flex-wrap gap-2">
                {CHARACTER_COLOR_PRESETS.map((preset) => (
                  <button key={preset.name} type="button" aria-label={t('entity.drawer.colorPreset', { name: preset.name })} aria-pressed={color === preset.name} onClick={() => setColor(preset.name)} className="size-4 rounded-full ring-offset-2 ring-offset-background transition-shadow aria-pressed:ring-2 aria-pressed:ring-foreground" style={{ backgroundColor: preset.hex }} />
                ))}
              </div>
              <div>
                <ImageArea imageUrl={avatarUrl} alt={t('entity.characterEditor.avatarAlt', { name })} placeholder={t('entity.characterEditor.avatarEmpty')} className="aspect-square w-full overflow-hidden rounded-xl" />
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {imageGen && <Button size="xs" variant="ghost" disabled={Boolean(avatarState.activeJob)} onClick={() => void generate('avatar')}><ArrowsClockwise />{t('entity.characterEditor.generateAvatar')}</Button>}
                  {uploadInput('character-avatar-upload', t('entity.characterEditor.uploadAvatar'), imageUpload('avatar'))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('entity.drawer.genderLabel')}>
                  <Select items={genderItems} value={gender} onValueChange={(value) => setGender(value as CharacterGender | typeof GENDER_UNSET)}>
                    <SelectTrigger aria-label={t('entity.drawer.genderLabel')} className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>{genderItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label={t('entity.drawer.ageLabel')} htmlFor="character-editor-age">
                  <Input id="character-editor-age" type="number" min={0} value={age} onChange={(event) => setAge(event.target.value)} />
                </Field>
              </div>
              <Field label={t('entity.drawer.occupationLabel')} htmlFor="character-editor-occupation">
                <Input id="character-editor-occupation" value={occupation} onChange={(event) => setOccupation(event.target.value)} />
              </Field>
              <Field label={t('entity.drawer.bioLabel.character')} htmlFor="character-editor-bio">
                <Textarea id="character-editor-bio" value={bio} onChange={(event) => setBio(event.target.value)} className="min-h-32 resize-y text-xs leading-6" />
              </Field>
              <Field label={t('entity.drawer.appearanceLabel')} htmlFor="character-editor-appearance">
                <Textarea id="character-editor-appearance" value={appearance} onChange={(event) => setAppearance(event.target.value)} className="min-h-28 resize-y text-xs leading-6" />
              </Field>
              <section>
                <SectionHeading title={t('entity.drawer.relationsHeading')} />
                <div className="mt-2 space-y-2">
                  {relations.map((relation) => {
                    const otherName = entityStore.getCharacter(relation.toId as CharacterId)?.name ?? t('entity.drawer.unknownPeer')
                    return (
                      <div key={relation.id} data-testid={`relation-row-${relation.id}`} className="flex items-center gap-2 text-xs">
                        <User className="size-4 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate"><b className="font-medium">{otherName}</b><span className="text-muted-foreground"> · {relation.label}</span></span>
                        <Button variant="ghost" size="icon-xs" aria-label={t('entity.drawer.deleteRelationAria', { name: otherName })} onClick={() => entityStore.deleteCharacterRelation(relation.id)}><X /></Button>
                      </div>
                    )
                  })}
                  <Select items={peers.map((peer) => ({ value: peer.id, label: peer.name }))} value={relationTo} onValueChange={setRelationTo}>
                    <SelectTrigger aria-label={t('entity.drawer.relationTargetLabel.character')} className="w-full"><SelectValue placeholder={t('entity.drawer.relationTargetPlaceholder.character')} /></SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>{peers.map((peer) => <SelectItem key={peer.id} value={peer.id}>{peer.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <div className="flex gap-2">
                    <Input aria-label={t('entity.drawer.relationLabelPlaceholder')} placeholder={t('entity.drawer.relationLabelPlaceholder')} value={relationLabel} onChange={(event) => setRelationLabel(event.target.value)} />
                    <Button size="sm" variant="outline" disabled={!relationTo || !relationLabel.trim()} onClick={addRelation}>{t('entity.drawer.addRelation')}</Button>
                  </div>
                </div>
              </section>
            </aside>
            <section data-testid="character-editor-look-image" className="min-h-0 space-y-5 overflow-y-auto p-5 md:p-6 xl:p-7">
              <SectionHeading title={t('entity.characterEditor.frontTitle')} detail={t('entity.characterEditor.currentLook')} />
              <div>
                <div className="relative">
                  <ImageArea imageUrl={frontUrl} alt={t('entity.characterEditor.frontAlt', { name: lookName })} placeholder={t('entity.characterEditor.frontEmpty')} className="aspect-square w-full overflow-hidden rounded-xl" />
                  {currentLook && (
                    <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 p-1 text-white shadow-lg backdrop-blur-md">
                      {imageGen && <Button size="sm" variant="ghost" className="rounded-full text-white hover:bg-white/20 hover:text-white" disabled={!character?.avatarAssetId || generating || uploading} onClick={() => void generate('front')}><ArrowsClockwise className={cn(generating && 'animate-spin')} />{frontAsset ? t('entity.characterEditor.regenerateFront') : t('entity.characterEditor.generateFront')}</Button>}
                      <label htmlFor="character-front-upload" role="button" tabIndex={0} aria-label={t('entity.characterEditor.uploadFront')} onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          document.getElementById('character-front-upload')?.click()
                        }
                      }} className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors hover:bg-white/20"><UploadSimple />{t('entity.characterEditor.uploadFront')}</label>
                      <input id="character-front-upload" data-testid="character-front-upload" type="file" accept="image/*" className="sr-only" onChange={imageUpload('front')} />
                    </div>
                  )}
                </div>
                {generating && <div data-testid="character-look-generating" className="mt-2 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full w-1/3 animate-pulse bg-foreground/50" /></div>}
              </div>
              <section>
                <SectionHeading title={t('entity.characterEditor.lookSwitcher')} detail={t('entity.characterEditor.lookCount', { count: looks.length })} />
                <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
                  {looks.map((look) => {
                    const imageAsset = look.assets.find((asset) => asset.role === 'reference')
                    return (
                      <button key={look.id} type="button" data-testid={`look-option-${look.id}`} aria-label={t('entity.characterEditor.switchLook', { name: look.id === selectedLookId ? lookName : look.name })} aria-pressed={look.id === selectedLookId} onClick={() => selectLook(look)} className={cn('group relative aspect-[3/4] overflow-hidden rounded-xl bg-muted text-left outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring', look.id === selectedLookId && 'ring-2 ring-foreground')}>
                        {imageAsset ? <img src={assetStore.url(imageAsset.assetId)} alt="" className="h-full w-full object-cover object-top" /> : <span className="grid h-full place-items-center text-muted-foreground"><Image className="size-6" /></span>}
                        <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-2 pb-2 pt-7 text-xs text-white">{look.id === selectedLookId ? lookName : look.name}</span>
                      </button>
                    )
                  })}
                  {!isNew && <button type="button" aria-label={t('entity.characterEditor.addLook')} onClick={addLook} className="grid aspect-[3/4] place-items-center rounded-xl border border-dashed border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><Plus className="size-5" /></button>}
                </div>
                <div className="mt-2 flex justify-end">
                  <Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" disabled={looks.length <= 1} title={looks.length <= 1 ? t('entity.characterEditor.keepLastLook') : undefined} onClick={() => setConfirmAction('look')}><Trash />{t('entity.characterEditor.deleteLook')}</Button>
                </div>
              </section>
            </section>
            <section data-testid="character-editor-look-settings" className="min-h-0 space-y-5 overflow-y-auto p-5 md:p-6 xl:p-7">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">{t('entity.characterEditor.currentLook')}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{String(Math.max(0, looks.findIndex((look) => look.id === selectedLookId) + 1)).padStart(2, '0')} / {String(looks.length).padStart(2, '0')}</span>
                </div>
                <Field label={t('entity.characterEditor.lookName')} htmlFor="character-look-name">
                  <Input id="character-look-name" value={lookName} onChange={(event) => setLookName(event.target.value)} className="h-10 px-0 text-xl font-semibold" disabled={!currentLook} />
                </Field>
                <Field label={t('entity.cardGrid.lookNoteLabel')} htmlFor="character-look-note">
                  <Textarea id="character-look-note" value={lookNote} onChange={(event) => setLookNote(event.target.value)} placeholder={t('entity.cardGrid.lookNotePlaceholder')} className="min-h-28 resize-y border-0 bg-muted/35 text-sm leading-6" disabled={!currentLook} />
                </Field>
              </div>
              {!isNew && (
                <section className="[&_[data-testid=character-voice]]:gap-2 [&_[data-testid=character-voice]]:py-0 [&_[data-testid=character-voice]]:ring-0">
                  <SectionHeading title={t('entity.characterEditor.voiceTitle')} />
                  <CharacterVoice characterId={characterId} characterName={name} />
                </section>
              )}
              <section>
                <SectionHeading title={t('entity.characterEditor.threeViewTitle')} detail={t('entity.characterEditor.currentLook')} />
                <div className="mt-3">
                  <ImageArea imageUrl={threeViewUrl} alt={t('entity.characterEditor.threeViewAlt', { name: lookName })} placeholder={t('entity.characterEditor.threeViewEmpty')} className="aspect-[3/2] w-full overflow-hidden rounded-xl [&_img]:object-contain" />
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    {imageGen && <Button size="xs" variant="ghost" disabled={!frontAsset || generating || uploading} onClick={() => setConfirmAction('generate-three-view')}><ArrowsClockwise />{threeViewAsset ? t('entity.cardGrid.rerollThreeView') : t('entity.cardGrid.generateThreeView')}</Button>}
                    {uploadInput('character-three-view-upload', t('entity.characterEditor.uploadThreeView'), imageUpload('three-view'))}
                    {threeViewAsset && <Button size="xs" variant="ghost" className="ml-auto text-destructive" onClick={() => setConfirmAction('three-view')}><Trash />{t('entity.cardGrid.deleteThreeView')}</Button>}
                  </div>
                </div>
              </section>
            </section>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmAction !== null} onOpenChange={(value) => { if (!value) setConfirmAction(null) }}>
        <AlertDialogContent data-dl-mention-aux="">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmationCopy.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmationCopy.detail}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant={confirmAction === 'generate-three-view' ? 'default' : 'destructive'} onClick={() => void confirm()}>
              {confirmAction === 'generate-three-view' ? (threeViewAsset ? t('entity.cardGrid.confirmReroll') : t('entity.cardGrid.generate')) : t('entity.drawer.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
