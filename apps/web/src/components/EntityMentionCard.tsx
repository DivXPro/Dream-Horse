import { useEffect, useMemo, useState } from 'react'
import { FilmSlate as Clapperboard, ChatText as MessageSquare, Package, Park, Users } from '@phosphor-icons/react'
import {
  CHARACTER_GENDER_OPTIONS,
  characterColorHex,
  characterLookJobRefId,
  computeDramaEntityStats,
} from '@dreamloom/script-core'
import type {
  Character,
  CharacterGender,
  CharacterId,
  EntityDictionary,
  Set,
  SetId,
  SetImageKind,
  Prop,
  PropId,
} from '@dreamloom/script-core'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { useTranslation } from '../i18n/index.js'
import { errorText } from '../i18n/ui-error.js'
import { EntityCard } from './EntityCardGrid.js'
import type { EntityCardItem } from './EntityCardGrid.js'
import { EntityEditDrawer } from './EntityEditDrawer.js'
import { avatarPrompt } from './entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { characterImageSlots, propImageSlots, setImageSlots, useEntityImageHistory } from '../imagegen/useEntityImageHistory.js'
import { isThreeViewImageBinding } from '../imagegen/api.js'
import { characterLookAssetId, saveCharacterStylingNote, updateCharacterLook } from '../entities/character-look.js'
import { useSetImageUpload } from '../entities/useSetImageUpload.js'

const FALLBACK_HEX = '#64748b'

/**
 * The full interactive entity card shown when hovering/clicking an @mention
 * tag in the script editor — the SAME card the 角色/道具 overview pages use
 * (upload, 生图 chains, look tabs, three-view), plus the edit drawer. The
 * script-react registry hands over {characterId|propId, name, dictionary,
 * close}; everything else comes from AppRuntimeContext, mirroring
 * CharactersView/PropsView wiring so both surfaces stay consistent.
 */
export type EntityMentionCardProps =
  | {
      kind?: 'character'
      characterId: CharacterId
      name: string
      dictionary?: EntityDictionary | undefined
      close: () => void
    }
  | {
      kind: 'prop'
      propId: PropId
      name: string
      dictionary?: EntityDictionary | undefined
      close: () => void
    }

export type EntityCardImageJobs = Pick<
  ReturnType<typeof useImageGenJobs>,
  'stateForRef' | 'createJob' | 'createLookJob' | 'createSetJob' | 'createEntityJob' | 'providers' | 'defaultProvider'
> & Partial<Pick<
  ReturnType<typeof useImageGenJobs>,
  'modelDefaults'
>>

export type EntityCardByIdProps = (
  | { kind?: 'character'; characterId: CharacterId; name?: string }
  | { kind: 'set'; setId: SetId; name?: string }
  | { kind: 'prop'; propId: PropId; name?: string }
) & {
  /** Share the surrounding view's job store instead of polling once per card. */
  imageJobs?: EntityCardImageJobs
  className?: string
  missingClassName?: string
  testId?: string
}

/** gender 值 → 语言包 key(CHARACTER_GENDER_OPTIONS 是 value→labelKey 的映射表)。 */
function genderLabelKey(value: CharacterGender): string {
  return CHARACTER_GENDER_OPTIONS.find((option) => option.value === value)?.labelKey ?? value
}

/** Laper 式档案行:性别 · 年龄 · 职业(与 CharactersView 同一口径)。 */
function profileMeta(character: Character, t: TFunction): string | undefined {
  const parts = [
    character.gender !== undefined ? t(genderLabelKey(character.gender)) : undefined,
    character.age !== undefined ? t('script.mentionCard.ageUnit', { age: character.age }) : undefined,
    character.occupation,
  ].filter((part) => part !== undefined && part !== '')
  return parts.length > 0 ? parts.join(' · ') : undefined
}

export function EntityCardById(props: EntityCardByIdProps) {
  const kind = props.kind ?? 'character'
  const { t, i18n } = useTranslation()
  const id =
    kind === 'character'
      ? (props as { characterId: CharacterId }).characterId
      : kind === 'set'
        ? (props as { setId: SetId }).setId
        : (props as { propId: PropId }).propId
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const uploadSetImage = useSetImageUpload()
  const ownImageGenJobs = useImageGenJobs(props.imageJobs === undefined ? (imageGen ?? null) : null)
  const imageGenJobs = props.imageJobs ?? ownImageGenJobs
  const { stateForRef } = imageGenJobs
  const [editing, setEditing] = useState(false)

  // Version-counter subscription (same pattern as the overview views): any
  // entity-store or session write bumps the version and the item memo
  // recomputes, so uploads/gen回填/抽屉编辑 reflect live.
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

  const character = kind === 'character' ? entityStore.getCharacter(id as CharacterId) : undefined
  const set = kind === 'set' ? entityStore.getSet(id as SetId) : undefined
  const prop = kind === 'prop' ? entityStore.getProp(id as PropId) : undefined
  const historySource = useMemo(() => {
    if (character) return [{ id, slots: characterImageSlots(character) }]
    if (set) return [{ id, slots: setImageSlots(set) }]
    if (prop) return [{ id, slots: propImageSlots(prop) }]
    return []
  }, [id, character, set, prop])
  const imageHistory = useEntityImageHistory(kind, historySource, (entry) => entry.slots, id).get(id)
  // version is the invalidation signal for session-derived stats.
  const stats = useMemo(() => computeDramaEntityStats(session), [session, version])

  // ── Character image chains (mirrors CharactersView) ──────────────────────

  const generateAvatar = async (target: Character) => {
    if (imageGen === undefined) return
    await imageGenJobs.createJob({
      prompt: avatarPrompt(target),
      targetAssetType: 'character_avatar',
      refId: target.id,
      binding: { entity: 'character', entityId: target.id, field: 'avatarAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const generateStyling = async (target: Character) => {
    if (imageGen === undefined || target.avatarAssetId === undefined) return
    await imageGenJobs.createLookJob(
      { characterId: target.id, kind: 'styling' },
      () => entityStore.waitForImageEntityWrites?.('character', target.id),
    )
  }

  const generateThreeView = async (target: Character) => {
    const referenceAssetId = characterLookAssetId(target, 'reference')
    if (imageGen === undefined || referenceAssetId === undefined) return
    await imageGenJobs.createLookJob(
      { characterId: target.id, kind: 'three_view' },
      () => entityStore.waitForImageEntityWrites?.('character', target.id),
    )
  }

  // ── Set image chains (mirrors SetsView) ────────────────────────

  const generateSet = (target: Set, kind: SetImageKind = 'scout') =>
    imageGenJobs.createSetJob(target, kind, () => entityStore.waitForImageEntityWrites?.('set', target.id))

  const submitTopView = (target: Set) => {
    void generateSet(target, 'top_view').catch((error: unknown) => {
      toast.error(t('script.mentionCard.topViewSubmitFailed'), {
        description: error instanceof Error ? errorText(error, t) : t('script.mentionCard.retryLater'),
      })
    })
  }

  const submitMultiView = (target: Set) => {
    void generateSet(target, 'multi_view').catch((error: unknown) => {
      toast.error(t('script.mentionCard.multiViewSubmitFailed'), {
        description: error instanceof Error ? errorText(error, t) : t('script.mentionCard.retryLater'),
      })
    })
  }

  const deleteTopView = (target: Set) => {
    const current = entityStore.getSet(target.id)
    if (!current) return
    const next = { ...current }
    delete next.topViewAssetId
    entityStore.upsertSet(next)
  }

  const deleteMultiView = (target: Set) => {
    const current = entityStore.getSet(target.id)
    if (!current) return
    const next = { ...current }
    delete next.multiViewAssetId
    entityStore.upsertSet(next)
  }

  // ── Prop image chain (mirrors PropsView) ─────────────────────────────────

  const generateProp = async () => {
    if (prop === undefined) return
    await imageGenJobs.createEntityJob(
      { entityId: prop.id, kind: 'prop' },
      () => entityStore.waitForImageEntityWrites?.('prop', prop.id),
    )
  }

  // ── Item assembly ─────────────────────────────────────────────────────────

  const item = useMemo<EntityCardItem | null>(() => {
    if (kind === 'character') {
      if (character === undefined) return null
      const characterStats = stats.characters.get(character.id)
      const meta = profileMeta(character, t)
      const referenceAssetId = characterLookAssetId(character, 'reference')
      const threeViewAssetId = characterLookAssetId(character, 'three_view')
      const previewImages = [
        ...(character.avatarAssetId !== undefined
          ? [{ url: assetStore.url(character.avatarAssetId), alt: character.name }]
          : []),
        ...(referenceAssetId !== undefined
          ? [{ url: assetStore.url(referenceAssetId), alt: t('script.mentionCard.stylingAlt', { name: character.name }) }]
          : []),
        ...(threeViewAssetId !== undefined
          ? [
              {
                url: assetStore.url(threeViewAssetId),
                alt: t('script.mentionCard.threeViewAlt', { name: character.name }),
              },
            ]
          : []),
      ]
      return {
        id: character.id,
        name: character.name,
        ...(meta !== undefined ? { meta } : {}),
        subtitle:
          character.bio !== undefined && character.bio !== '' ? character.bio : t('script.mentionCard.bioFallback'),
        stats: [
          { icon: Clapperboard, text: `${characterStats?.sceneCount ?? 0}` },
          { icon: MessageSquare, text: `${characterStats?.lineCount ?? 0}` },
        ],
        placeholderColor: characterColorHex(character.color) ?? FALLBACK_HEX,
        previewImages,
        look: {
          ...(character.look?.stylingNote !== undefined ? { note: character.look.stylingNote } : {}),
          onNoteChange: (note) => saveCharacterStylingNote(entityStore, character.id, note),
          ...(referenceAssetId !== undefined
            ? { imageUrl: assetStore.url(referenceAssetId) }
            : {}),
          ...(threeViewAssetId !== undefined
            ? { threeViewImageUrl: assetStore.url(threeViewAssetId) }
            : {}),
          // 定妆照链:需要先形象图作为参考图。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(characterLookJobRefId(character.id)),
                  onGenerate: () => void generateStyling(character).catch(() => {}),
                  onRetry: () => {
                    const failedJob = stateForRef(characterLookJobRefId(character.id)).failedJob
                    if (isThreeViewImageBinding(failedJob?.request.binding)) {
                      void generateThreeView(character).catch(() => {})
                    } else {
                      void generateStyling(character).catch(() => {})
                    }
                  },
                  ...(character.avatarAssetId === undefined
                    ? { disabledHint: t('script.mentionCard.needAvatarFirst') }
                    : {}),
                },
              }
            : {}),
          // 三视图追加生成:已有定妆照后以它为参考图派生。
          ...(imageGen !== undefined && referenceAssetId !== undefined
            ? {
                threeViewGen: {
                  state: stateForRef(characterLookJobRefId(character.id)),
                  onGenerate: () => void generateThreeView(character).catch(() => {}),
                },
              }
            : {}),
          ...(threeViewAssetId !== undefined
            ? { onThreeViewDelete: () => deleteThreeView(character.id) }
            : {}),
        },
        ...(character.avatarAssetId !== undefined
          ? { imageUrl: assetStore.url(character.avatarAssetId) }
          : {}),
        // 形象图链:点击直接以角色形象提示词生成。
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(character.id),
                onGenerate: () => void generateAvatar(character).catch(() => {}),
              },
            }
          : {}),
      }
    }
    if (kind === 'set') {
      if (set === undefined) return null
      const setStats = stats.sets.get(set.id)
      return {
        id: set.id,
        name: set.name,
        subtitle:
          set.description !== undefined && set.description !== ''
            ? set.description
            : t('script.mentionCard.setDescriptionFallback'),
        stats: [
          { icon: Clapperboard, text: `${setStats?.sceneCount ?? 0}` },
          { icon: Users, text: `${setStats?.characterCount ?? 0}` },
        ],
        placeholderVariant: 'icon',
        placeholderIcon: Park,
        ...(set.imageAssetId !== undefined
          ? { imageUrl: assetStore.url(set.imageAssetId) }
          : {}),
        ...((imageGen && set.imageAssetId) || set.topViewAssetId || set.multiViewAssetId
          ? {
              topView: {
                ...(set.topViewAssetId !== undefined
                  ? { imageUrl: assetStore.url(set.topViewAssetId) }
                  : {}),
                ...(imageGen && set.imageAssetId ? { onGenerate: () => submitTopView(set) } : {}),
                onUpload: (file: File) => uploadSetImage(set.id, 'top_view', file),
                ...(set.topViewAssetId !== undefined
                  ? { onDelete: () => deleteTopView(set) }
                  : {}),
              },
              multiView: {
                ...(set.multiViewAssetId !== undefined
                  ? { imageUrl: assetStore.url(set.multiViewAssetId) }
                  : {}),
                ...(imageGen && set.imageAssetId ? { onGenerate: () => submitMultiView(set) } : {}),
                onUpload: (file: File) => uploadSetImage(set.id, 'multi_view', file),
                ...(set.multiViewAssetId !== undefined
                  ? { onDelete: () => deleteMultiView(set) }
                  : {}),
              },
            }
          : {}),
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(set.id),
                onGenerate: () => void generateSet(set).catch(() => {}),
                onRetry: () => {
                  const failedJob = stateForRef(set.id).failedJob
                  if (
                    failedJob?.request.binding?.entity === 'set' &&
                    failedJob.request.binding.field === 'multiViewAssetId'
                  ) {
                    submitMultiView(set)
                  } else if (
                    failedJob?.request.binding?.entity === 'set' &&
                    failedJob.request.binding.field === 'topViewAssetId'
                  ) {
                    submitTopView(set)
                  } else {
                    void generateSet(set).catch(() => {})
                  }
                },
              },
            }
          : {}),
      }
    }
    if (kind === 'prop') {
      if (prop === undefined) return null
      return {
        id: prop.id,
        name: prop.name,
        meta: prop.category || t('script.mentionCard.uncategorized'),
        subtitle:
          prop.description !== undefined && prop.description !== ''
            ? prop.description
            : t('script.mentionCard.descriptionFallback'),
        stats: [{ icon: Package, text: prop.category || t('script.mentionCard.uncategorized') }],
        placeholderVariant: 'icon',
        placeholderIcon: Package,
        ...(prop.imageAssetId !== undefined ? { imageUrl: assetStore.url(prop.imageAssetId) } : {}),
        // 设定图链:点击直接生成,无弹窗(与 PropsView 一致)。未配置
        // imageGen 时显式隐藏生图按钮。
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(prop.id),
                onGenerate: () => void generateProp().catch(() => {}),
                onRetry: () => void generateProp().catch(() => {}),
              },
            }
          : { hideGen: true }),
      }
    }
    return null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, character, set, prop, stats, assetStore, imageGen, stateForRef, uploadSetImage, version, t, i18n.language])

  if (item === null) {
    // 实体已删除(失效引用):只给名字快照,不提供操作。
    const deletedKey =
      kind === 'character'
        ? 'script.mentionCard.deletedCharacter'
        : kind === 'set'
          ? 'script.mentionCard.deletedSet'
          : 'script.mentionCard.deletedProp'
    return (
      <div
        className={`${props.className ?? ''} ${props.missingClassName ?? ''}`.trim()}
        data-testid={props.testId}
      >
        <div className="text-sm font-medium">{props.name ?? ''}</div>
        <div className="text-xs text-muted-foreground">{t(deletedKey)}</div>
      </div>
    )
  }

  const uploadMain = async (_item: EntityCardItem, file: File) => {
    if (kind === 'character') {
      const { assetId } = await assetStore.upload(file, 'character_avatar')
      const current = entityStore.getCharacter(id as CharacterId)
      if (!current) return
      entityStore.upsertCharacter({ ...current, avatarAssetId: assetId })
      return
    }
    if (kind === 'set') {
      return uploadSetImage(id as SetId, 'scout', file)
    }
    try {
      const { assetId } = await assetStore.upload(file, 'prop_image')
      const current = entityStore.getProp(id as PropId)
      if (current) entityStore.upsertProp({ ...current, imageAssetId: assetId })
    } catch {
      toast.error(t('script.mentionCard.propUploadFailed'))
    }
  }

  const uploadLook = async (_item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'character_styling')
    const current = entityStore.getCharacter(id as CharacterId)
    if (!current) return
    entityStore.upsertCharacter(updateCharacterLook(current, {
      asset: { assetId, role: 'reference' },
      removeAssetRoles: ['three_view'],
    }))
  }

  const deleteLook = () => {
    const current = entityStore.getCharacter(id as CharacterId)
    if (!current) return
    entityStore.upsertCharacter(updateCharacterLook(current, { removeAssetRoles: ['reference', 'three_view'] }))
  }

  const deleteMainImage = () => {
    if (kind === 'set') {
      const current = entityStore.getSet(id as SetId)
      if (!current) return
      const next = { ...current }
      delete next.imageAssetId
      delete next.topViewAssetId
      delete next.multiViewAssetId
      entityStore.upsertSet(next)
      return
    }
    const current = entityStore.getCharacter(id as CharacterId)
    if (!current) return
    const next = { ...current }
    delete next.avatarAssetId
    entityStore.upsertCharacter(next)
  }

  function deleteThreeView(characterId: CharacterId) {
    const current = entityStore.getCharacter(characterId)
    if (!current) return
    entityStore.upsertCharacter(updateCharacterLook(current, { removeAssetRoles: ['three_view'] }))
  }

  return (
    <div className={props.className} data-testid={props.testId}>
      <EntityCard
        item={imageHistory ? { ...item, imageHistory } : item}
        inpaint={{ kind, jobs: imageGenJobs }}
        onEdit={() => setEditing(true)}
        onUpload={uploadMain}
        {...(kind === 'character'
          ? { onUploadLook: uploadLook, onDeleteLook: deleteLook, onDeleteImage: deleteMainImage }
          : kind === 'set'
            ? { onDeleteImage: deleteMainImage }
            : {})}
      />
      {editing && (
        <EntityEditDrawer
          kind={kind}
          entityId={id}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(false)
          }}
        />
      )}
    </div>
  )
}

export function EntityMentionCard(props: EntityMentionCardProps) {
  return (
    <EntityCardById
      {...props}
      className="dl-entity-mention-card"
      missingClassName="dl-entity-mention-card-missing"
      testId="dl-entity-mention-card"
    />
  )
}
