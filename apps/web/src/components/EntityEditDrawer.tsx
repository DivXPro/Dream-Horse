import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import {
  CHARACTER_COLOR_PRESETS,
  CHARACTER_GENDER_OPTIONS,
  DEFAULT_CHARACTER_COLOR,
  computeDramaEntityStats,
  createId,
} from '@dreamloom/script-core'
import type {
  Character,
  CharacterGender,
  CharacterId,
  EntityRelation,
  Set,
  SetId,
  Prop,
  PropId,
} from '@dreamloom/script-core'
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '../i18n/index.js'
import { characterLookAssetId } from '../entities/character-look.js'
import { useAppRuntime } from '../runtime.js'
import { CharacterVoice } from './CharacterVoice.js'

export type EntityEditDrawerProps = {
  kind: 'character' | 'set' | 'prop'
  /** Existing entity id. Mutually exclusive with `isNew`. */
  entityId?: string
  /** When true, the drawer creates a new entity on save. */
  isNew?: boolean
  /**
   * Prefilled name for the create flow (e.g. the typed @query from a prop
   * mention). Only applied while `isNew`; existing-entity loads ignore it.
   */
  initialName?: string
  /**
   * Called with the actual entity id after a prop upsert succeeds, before the
   * drawer closes. Creation callbacks own insertion/editor focus, so the
   * drawer persists and reports without duplicating host logic.
   */
  onSaved?: (entityId: string) => void
  open: boolean
  onOpenChange(open: boolean): void
}

/**
 * Per-kind field configuration: the drawer is one component whose sections
 * switch on this config, so Task 15's sets view gets its drawer by
 * passing kind='set' with zero changes here. All labels resolve through
 * t() per render so a language switch re-renders the drawer copy.
 */
type KindConfig = {
  title: string
  subtitle: string
  nameLabel: string
  bioLabel: string
  hasColor: boolean
  /** Character-only fixed profile fields (性别/年龄/职业/形象). */
  hasProfile: boolean
  hasGroup: boolean
  groupLabel?: string
  relationTargetLabel: string
  relationTargetPlaceholder: string
  /** Sheet width class: Laper-style character editor is wider than set. */
  widthClass: string
}

function kindConfig(kind: EntityEditDrawerProps['kind'], t: TFunction): KindConfig {
  if (kind === 'character') {
    return {
      title: t('entity.drawer.editTitle.character'),
      subtitle: t('entity.drawer.subtitle.character'),
      nameLabel: t('entity.drawer.nameLabel.character'),
      bioLabel: t('entity.drawer.bioLabel.character'),
      hasColor: true,
      hasProfile: true,
      hasGroup: false,
      relationTargetLabel: t('entity.drawer.relationTargetLabel.character'),
      relationTargetPlaceholder: t('entity.drawer.relationTargetPlaceholder.character'),
      widthClass: 'sm:max-w-lg',
    }
  }
  if (kind === 'set') {
    return {
      title: t('entity.drawer.editTitle.set'),
      subtitle: t('entity.drawer.subtitle.set'),
      nameLabel: t('entity.drawer.nameLabel.set'),
      bioLabel: t('entity.drawer.bioLabel.set'),
      hasColor: false,
      hasProfile: false,
      hasGroup: true,
      groupLabel: t('entity.drawer.groupLabel'),
      relationTargetLabel: t('entity.drawer.relationTargetLabel.set'),
      relationTargetPlaceholder: t('entity.drawer.relationTargetPlaceholder.set'),
      widthClass: 'sm:max-w-md',
    }
  }
  return {
    title: t('entity.drawer.editTitle.prop'),
    subtitle: t('entity.drawer.subtitle.prop'),
    nameLabel: t('entity.drawer.nameLabel.prop'),
    bioLabel: t('entity.drawer.bioLabel.prop'),
    hasColor: false,
    hasProfile: false,
    hasGroup: false,
    relationTargetLabel: '',
    relationTargetPlaceholder: '',
    widthClass: 'sm:max-w-md',
  }
}

/** The cleared state gets a sentinel value that maps back to `undefined` on
 *  save (空值留给 Base UI 的 null 语义,不混入表单)。 */
const GENDER_UNSET = 'unset'

/**
 * Shared entity edit drawer (Tasks 14 + 15): local form state committed by a
 * single upsert on 保存, palette color picker, fixed character profile fields
 * (性别/年龄/职业·身份/形象描述), relation list/add/remove, and delete
 * protection. All store reads are live — the version-counter subscription
 * mirrors the pattern used by CharactersView.
 *
 * `isNew` mode: the entity does not exist until 保存. The color preset is
 * chosen at open time; closing without saving discards the draft.
 */
export function EntityEditDrawer({
  kind,
  entityId,
  isNew = false,
  initialName,
  onSaved,
  open,
  onOpenChange,
}: EntityEditDrawerProps) {
  const { session, entityStore } = useAppRuntime()
  const { t } = useTranslation()
  const config = kindConfig(kind, t)
  const characterEntity =
    kind === 'character' && !isNew && entityId !== undefined
      ? entityStore.getCharacter(entityId as CharacterId)
      : undefined
  const characterDescription = characterEntity?.appearance ?? characterEntity?.bio
  const characterAvatarAssetId = characterEntity?.avatarAssetId
  const characterStylingAssetId = characterEntity ? characterLookAssetId(characterEntity, 'reference') : undefined
  const characterThreeViewAssetId = characterEntity ? characterLookAssetId(characterEntity, 'three_view') : undefined
  const newIdRef = useRef(
    entityId ?? createId(kind === 'character' ? 'character' : kind === 'prop' ? 'prop' : 'set'),
  )

  // Version-counter subscription (same pattern as CharactersView): entity or
  // session writes re-render so relations/stats stay live while the drawer is
  // open.
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion((value) => value + 1)
    const unsubscribeEntities = entityStore.subscribe(bump)
    const unsubscribeSession = session.subscribe(bump)
    return () => {
      unsubscribeEntities()
      unsubscribeSession()
    }
  }, [entityStore, session])

  const resolvedEntity: Character | Set | Prop | undefined =
    kind === 'character'
      ? isNew
        ? undefined
        : entityStore.getCharacter(entityId as CharacterId)
      : kind === 'prop'
        ? isNew
          ? undefined
          : entityStore.getProp(entityId as PropId)
        : isNew
          ? undefined
          : entityStore.getSet(entityId as SetId)

  // ── Form state (local until 保存) ─────────────────────────────────────────
  const [name, setName] = useState('')
  const [color, setColor] = useState('')
  const [bio, setBio] = useState('')
  const [groupName, setGroupName] = useState('')
  // Prop-only category (道具分类).
  const [category, setCategory] = useState('')
  // Character profile (年龄 stays a string in the form; parsed on save).
  const [gender, setGender] = useState<CharacterGender | typeof GENDER_UNSET>(GENDER_UNSET)
  const [age, setAge] = useState('')
  const [occupation, setOccupation] = useState('')
  const [appearance, setAppearance] = useState('')

  // `items` lets Base UI resolve the trigger label without opening the popup
  // (otherwise the raw value, e.g. 'male', shows instead of 男). Labels go
  // through the host i18n bundle (script-core labelKey → t()); recomputed on
  // every render so a language switch re-resolves them.
  const genderSelectItems = [
    { value: GENDER_UNSET, label: t('entity.drawer.genderUnset') },
    ...CHARACTER_GENDER_OPTIONS.map((option) => ({
      value: option.value,
      label: t(option.labelKey),
    })),
  ]

  // ── Relation composer state ───────────────────────────────────────────────
  const [relationTo, setRelationTo] = useState<string | null>(null)
  const [relationLabel, setRelationLabel] = useState('')

  const activeSave = useRef<symbol | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  // Load the entity into the form whenever the drawer opens for a (new) id.
  useLayoutEffect(() => {
    if (!open) return
    setSaving(false)
    setSaveError(false)
    setConfirmOpen(false)
    setRelationTo(null)
    setRelationLabel('')
    if (kind === 'character') {
      const character = isNew ? undefined : entityStore.getCharacter(entityId as CharacterId)
      setName(character?.name ?? initialName ?? '')
      setColor(
        character?.color ??
          // 新建:随机分配一个色板颜色(保存前都可在抽屉里改)。
          CHARACTER_COLOR_PRESETS[Math.floor(Math.random() * CHARACTER_COLOR_PRESETS.length)]
            ?.name ??
          DEFAULT_CHARACTER_COLOR,
      )
      setBio(character?.bio ?? '')
      setGroupName('')
      setCategory('')
      setGender(character?.gender ?? GENDER_UNSET)
      setAge(character?.age !== undefined ? String(character.age) : '')
      setOccupation(character?.occupation ?? '')
      setAppearance(character?.appearance ?? '')
    } else if (kind === 'prop') {
      const prop = isNew ? undefined : entityStore.getProp(entityId as PropId)
      setName(prop?.name ?? initialName ?? '')
      setColor('')
      setBio(prop?.description ?? '')
      setGroupName('')
      setCategory(prop?.category ?? '')
    } else {
      const set = isNew ? undefined : entityStore.getSet(entityId as SetId)
      setName(set?.name ?? initialName ?? '')
      setColor('')
      setBio(set?.description ?? '')
      setGroupName(set?.groupName ?? '')
      setCategory('')
    }
    return () => { activeSave.current = null }
  }, [open, entityId, kind, isNew, initialName, entityStore])

  // 道具不统计场次，跳过整份 stats 计算（删除确认直接走 deletePlain）。
  const sceneCount = useMemo(() => {
    if (kind === 'prop') return 0
    const stats = computeDramaEntityStats(session)
    return kind === 'character'
      ? (stats.characters.get(entityId as CharacterId)?.scenes.length ?? 0)
      : (stats.sets.get(entityId as SetId)?.scenes.length ?? 0)
    // version invalidates session-derived data.
  }, [kind, entityId, session, version])

  // 有向关系：当前抽屉只展示「当前角色 → 别人」的关系。
  // 别人指向当前角色的关系需要到对方抽屉查看。
  // 布景和道具无关系编辑器，关系卡片仅对角色渲染。
  const relations: readonly EntityRelation[] =
    kind === 'prop'
      ? []
      : (
          kind === 'character'
            ? entityStore.getCharacterRelations()
            : entityStore.getSetRelations()
        ).filter((relation) => relation.fromId === (entityId ?? newIdRef.current))

  const peers: readonly (Character | Set)[] =
    kind === 'prop'
      ? []
      : (kind === 'character' ? entityStore.getCharacters() : entityStore.getSets()).filter(
          (peer) => peer.id !== entityId,
        )

  const peerName = (id: string): string =>
    (kind === 'character'
      ? entityStore.getCharacter(id as CharacterId)?.name
      : entityStore.getSet(id as SetId)?.name) ?? t('entity.drawer.unknownPeer')

  const persist = () => {
    const id = entityId ?? newIdRef.current
    if (kind === 'character') {
      const current = entityStore.getCharacter(id as CharacterId)
      const next: Character = {
        ...(current ?? {
          id: id as CharacterId,
          name: '',
          color: DEFAULT_CHARACTER_COLOR,
          createdAt: Date.now(),
        }),
        name: name.trim() === '' ? (current?.name ?? t('entity.drawer.unnamed.character')) : name.trim(),
        color: color === '' ? (current?.color ?? DEFAULT_CHARACTER_COLOR) : color,
      }
      if (bio.trim() === '') delete next.bio
      else next.bio = bio
      if (gender === GENDER_UNSET) delete next.gender
      else next.gender = gender
      const parsedAge = age.trim() === '' ? undefined : Number(age)
      if (parsedAge === undefined || !Number.isFinite(parsedAge)) delete next.age
      else next.age = parsedAge
      if (occupation.trim() === '') delete next.occupation
      else next.occupation = occupation.trim()
      if (appearance.trim() === '') delete next.appearance
      else next.appearance = appearance
      return entityStore.upsertCharacter(next)
    } else if (kind === 'prop') {
      const current = entityStore.getProp(id as PropId)
      const next: Prop = {
        ...(current ?? {
          id: id as PropId,
          name: '',
          createdAt: Date.now(),
        }),
        name: name.trim() === '' ? (current?.name ?? t('entity.drawer.unnamed.prop')) : name.trim(),
      }
      if (bio.trim() === '') delete next.description
      else next.description = bio.trim()
      const categoryValue = category.trim()
      if (categoryValue === '') delete next.category
      else next.category = categoryValue
      // 形象图(imageAssetId)不由本抽屉编辑,随 ...(current) 原样保留。
      return entityStore.upsertProp(next)
    } else {
      const current = entityStore.getSet(id as SetId)
      const next: Set = {
        ...(current ?? {
          id: id as SetId,
          name: '',
          createdAt: Date.now(),
        }),
        name: name.trim() === '' ? (current?.name ?? t('entity.drawer.unnamed.set')) : name.trim(),
      }
      if (bio.trim() === '') delete next.description
      else next.description = bio
      const group = groupName.trim()
      if (group === '') delete next.groupName
      else next.groupName = group
      return entityStore.upsertSet(next)
    }
  }

  const save = async () => {
    if (activeSave.current) return
    const attempt = Symbol()
    activeSave.current = attempt
    setSaving(true)
    setSaveError(false)
    try {
      const pending = persist()
      if (pending) await pending
      if (activeSave.current !== attempt) return
      if (kind === 'prop') onSaved?.(entityId ?? newIdRef.current)
      onOpenChange(false)
    } catch {
      if (activeSave.current === attempt) setSaveError(true)
    } finally {
      if (activeSave.current === attempt) {
        activeSave.current = null
        setSaving(false)
      }
    }
  }

  const addRelation = () => {
    const label = relationLabel.trim()
    if (relationTo === null || label === '') return
    const relation: EntityRelation = {
      id: createId('relation'),
      fromId: entityId ?? newIdRef.current,
      toId: relationTo,
      label,
      createdAt: Date.now(),
    }
    if (kind === 'character') entityStore.upsertCharacterRelation(relation)
    else entityStore.upsertSetRelation(relation)
    setRelationTo(null)
    setRelationLabel('')
  }

  const removeRelation = (id: string) => {
    if (kind === 'character') entityStore.deleteCharacterRelation(id)
    else entityStore.deleteSetRelation(id)
  }

  const confirmDelete = () => {
    if (isNew) {
      // Nothing was persisted; just close.
    } else if (kind === 'character') {
      entityStore.deleteCharacter(entityId as CharacterId)
    } else if (kind === 'prop') {
      entityStore.deleteProp(entityId as PropId)
    } else {
      entityStore.deleteSet(entityId as SetId)
    }
    setConfirmOpen(false)
    onOpenChange(false)
  }

  const deleteTitle = isNew
    ? t('entity.drawer.cancelCreateTitle')
    : t(`entity.drawer.deleteTitle.${kind}`)
  const deleteDescription = isNew
    ? t('entity.drawer.cancelCreateDetail')
    : sceneCount > 0 && kind !== 'prop'
      ? t(`entity.drawer.deleteWithScenes.${kind}`, { sceneCount })
      : t(`entity.drawer.deleteConfirm.${kind}`)

  return (
    <>
      {/* disablePointerDismissal is conditional: normally clicking the
          backdrop closes the drawer (cancel edit), but while the delete
          AlertDialog is open we must keep the sheet alive so that the
          dialog's own backdrop/outside press only dismisses itself. */}
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) activeSave.current = null
          onOpenChange(next)
        }}
        disablePointerDismissal={confirmOpen}
      >
        <SheetContent
          className={`overflow-y-auto ${config.widthClass}`}
          data-testid="entity-edit-drawer"
          // 由 @mention tag 卡片打开时属于卡片会话:tag 卡片的外点关闭逻辑
          // 忽略 data-dl-mention-aux 内的交互(浮层 portal 在卡片 DOM 之外)。
          data-dl-mention-aux=""
        >
          <SheetHeader>
            <SheetTitle>
              {isNew ? t(`entity.drawer.newTitle.${kind}`) : config.title}
            </SheetTitle>
            <SheetDescription>{config.subtitle}</SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-4" inert={saving}>
            {/* ── 基本信息区块 ── */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">{t('entity.drawer.basicInfo')}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {/* 名称 */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="entity-name-input" className="text-sm font-medium">
                    {config.nameLabel}
                  </label>
                  <Input
                    id="entity-name-input"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    {...NO_SUGGESTIONS}
                  />
                </div>

                {/* 分类（prop） */}
                {kind === 'prop' && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="entity-category-input" className="text-sm font-medium">
                      {t('entity.drawer.categoryLabel')}
                    </label>
                    <Input
                      id="entity-category-input"
                      value={category}
                      onChange={(event) => setCategory(event.target.value)}
                      {...NO_SUGGESTIONS}
                    />
                  </div>
                )}

                {/* 色板（character） */}
                {config.hasColor && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium">{t('entity.drawer.characterColor')}</span>
                    <div role="group" aria-label={t('entity.drawer.characterColor')} className="flex flex-wrap gap-2">
                      {CHARACTER_COLOR_PRESETS.map((preset) => (
                        <button
                          key={preset.name}
                          type="button"
                          aria-label={t('entity.drawer.colorPreset', { name: preset.name })}
                          aria-pressed={color === preset.name}
                          onClick={() => setColor(preset.name)}
                          className="size-6 rounded-full ring-offset-2 ring-offset-background transition-shadow data-[pressed=true]:ring-2 data-[pressed=true]:ring-foreground"
                          data-pressed={color === preset.name}
                          style={{ backgroundColor: preset.hex }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* 分组（set） */}
                {config.hasGroup && !isNew && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="entity-group-input" className="text-sm font-medium">
                      {config.groupLabel}
                    </label>
                    <Input
                      id="entity-group-input"
                      value={groupName}
                      onChange={(event) => setGroupName(event.target.value)}
                      {...NO_SUGGESTIONS}
                    />
                  </div>
                )}

                {/* 固定档案字段（character） */}
                {config.hasProfile && (
                  <>
                    <div className="flex gap-3">
                      <div className="flex flex-1 flex-col gap-1.5">
                        <span className="text-sm font-medium">{t('entity.drawer.genderLabel')}</span>
                        <Select
                          items={genderSelectItems}
                          value={gender}
                          onValueChange={(value) => setGender(value as CharacterGender)}
                        >
                          <SelectTrigger aria-label={t('entity.drawer.genderLabel')} className="w-full max-w-56">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            {genderSelectItems.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex flex-1 flex-col gap-1.5">
                        <label htmlFor="entity-age-input" className="text-sm font-medium">
                          {t('entity.drawer.ageLabel')}
                        </label>
                        <Input
                          id="entity-age-input"
                          className="w-full max-w-56"
                          type="number"
                          min={0}
                          value={age}
                          onChange={(event) => setAge(event.target.value)}
                          {...NO_SUGGESTIONS}
                        />
                      </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="entity-occupation-input" className="text-sm font-medium">
                        {t('entity.drawer.occupationLabel')}
                      </label>
                      <Input
                        id="entity-occupation-input"
                        value={occupation}
                        onChange={(event) => setOccupation(event.target.value)}
                        {...NO_SUGGESTIONS}
                      />
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            {/* 服化道:音色紧跟基本信息,不混入主体/视频资源等其他能力。 */}
            {kind === 'character' && !isNew && entityId !== undefined && (
              <CharacterVoice
                characterId={entityId}
                characterName={characterEntity?.name ?? name}
              />
            )}

            {/* ── 角色小传 / 描述区块 ── */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">{config.bioLabel}</CardTitle>
              </CardHeader>
              <CardContent>
                <Textarea
                  id="entity-bio-input"
                  aria-label={config.bioLabel}
                  value={bio}
                  onChange={(event) => setBio(event.target.value)}
                  className="min-h-[140px]"
                />
              </CardContent>
            </Card>

            {/* ── 形象描述区块(character,对齐 Laper 的「形象备注」分区) ── */}
            {config.hasProfile && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">{t('entity.drawer.appearanceLabel')}</CardTitle>
                  <CardDescription className="text-xs">
                    {t('entity.drawer.appearanceHint')}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Textarea
                    id="entity-appearance-input"
                    aria-label={t('entity.drawer.appearanceLabel')}
                    value={appearance}
                    onChange={(event) => setAppearance(event.target.value)}
                  />
                </CardContent>
              </Card>
            )}

            {/* ── 关系区块（仅角色） ── */}
            {kind === 'character' && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">{t('entity.drawer.relationsHeading')}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {relations.map((relation) => {
                    // 有向关系：列表里当前角色固定是 fromId，otherId 就是 toId。
                    const otherId = relation.toId
                    const otherName = peerName(otherId)
                    return (
                      <div
                        key={relation.id}
                        data-testid={`relation-row-${relation.id}`}
                        className="flex items-center gap-2 text-sm"
                      >
                        <span className="font-medium">{otherName}</span>
                        <span className="text-muted-foreground">·</span>
                        <span>{relation.label}</span>
                        <Button
                          variant="ghost"
                          size="xs"
                          aria-label={t('entity.drawer.deleteRelationAria', { name: otherName })}
                          className="ml-auto"
                          onClick={() => removeRelation(relation.id)}
                        >
                          {t('common.delete')}
                        </Button>
                      </div>
                    )
                  })}
                  <div className="flex items-center gap-2">
                    <Select
                      // Base UI 的 Select.Value 只从 items 解析 label;
                      // 不传会把选中值原样显示成 character_002 这样的 id。
                      items={peers.map((peer) => ({ value: peer.id, label: peer.name }))}
                      value={relationTo}
                      onValueChange={(value) => setRelationTo(value)}
                    >                      <SelectTrigger aria-label={config.relationTargetLabel} className="w-36">
                        <SelectValue placeholder={config.relationTargetPlaceholder} />
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        {peers.map((peer) => (
                          <SelectItem key={peer.id} value={peer.id}>
                            {peer.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <label htmlFor="relation-label-input" className="sr-only">
                      {t('entity.drawer.relationLabelPlaceholder')}
                    </label>
                    <Input
                      id="relation-label-input"
                      placeholder={t('entity.drawer.relationLabelPlaceholder')}
                      value={relationLabel}
                      onChange={(event) => setRelationLabel(event.target.value)}
                      {...NO_SUGGESTIONS}
                    />
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={relationTo === null || relationLabel.trim() === ''}
                      onClick={addRelation}
                    >
                      {t('entity.drawer.addRelation')}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          <SheetFooter className="sticky bottom-0 z-10 flex-row flex-wrap justify-between border-t bg-popover">
            {saveError && <p role="alert" className="w-full text-xs text-destructive">{t('entity.drawer.relationEditor.saveError')}</p>}
            <Button variant="destructive" disabled={saving} onClick={() => setConfirmOpen(true)}>
              {t('common.delete')}
            </Button>
            <Button disabled={saving} onClick={save}>{t(saving ? 'entity.drawer.relationEditor.saving' : 'common.save')}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{deleteDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmOpen(false)}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              {t('entity.drawer.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
