import { useEffect, useMemo, useState } from 'react'
import { Clapperboard, MessageSquare, Package, Users } from 'lucide-react'
import {
  CHARACTER_GENDER_OPTIONS,
  characterColorHex,
  computeDramaEntityStats,
} from '@dreamloom/script-core'
import type {
  Character,
  CharacterGender,
  CharacterId,
  EntityDictionary,
  Location,
  LocationId,
  Prop,
  PropId,
} from '@dreamloom/script-core'
import { toast } from 'sonner'
import { useTranslation } from '../i18n/index.js'
import { EntityCard } from './EntityCardGrid.js'
import type { EntityCardItem } from './EntityCardGrid.js'
import { EntityEditDrawer } from './EntityEditDrawer.js'
import {
  avatarPrompt,
  locationPrompt,
  locationTopViewPrompt,
  propPrompt,
  stylingPrompt,
  stylingRefId,
} from './entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'
import type { CreateImageJobBody, ImageGenJobDto } from '../imagegen/api.js'

const BIO_FALLBACK = '暂无人物小传…'
const DESCRIPTION_FALLBACK = '暂无描述…'
const FALLBACK_HEX = '#64748b'

/**
 * The full interactive entity card shown when hovering/clicking an @mention
 * tag in the script editor — the SAME card the 人物/道具 overview pages use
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

export type EntityCardImageJobs = {
  stateForRef(refId: string): RefImageState
  createJob(body: CreateImageJobBody): Promise<ImageGenJobDto>
}

export type EntityCardByIdProps = (
  | { kind?: 'character'; characterId: CharacterId; name?: string }
  | { kind: 'location'; locationId: LocationId; name?: string }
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
function profileMeta(character: Character, tLabel: (key: string) => string): string | undefined {
  const parts = [
    character.gender !== undefined ? tLabel(genderLabelKey(character.gender)) : undefined,
    character.age !== undefined ? `${character.age}岁` : undefined,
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
      : kind === 'location'
        ? (props as { locationId: LocationId }).locationId
        : (props as { propId: PropId }).propId
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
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
  const location = kind === 'location' ? entityStore.getLocation(id as LocationId) : undefined
  const prop = kind === 'prop' ? entityStore.getProp(id as PropId) : undefined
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
    const refId = stylingRefId(target.id)
    await imageGenJobs.createJob({
      prompt: stylingPrompt(target, false),
      mode: 'image_to_image',
      targetAssetType: 'character_styling',
      refId,
      referenceAssetIds: [target.avatarAssetId],
      binding: { entity: 'character', entityId: target.id, field: 'stylingAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const generateThreeView = async (target: Character) => {
    if (imageGen === undefined || target.stylingAssetId === undefined) return
    const refId = stylingRefId(target.id)
    await imageGenJobs.createJob({
      prompt: stylingPrompt(target, true),
      mode: 'image_to_image',
      targetAssetType: 'character_styling',
      refId,
      referenceAssetIds: [target.stylingAssetId],
      binding: { entity: 'character', entityId: target.id, field: 'stylingThreeViewAssetId' },
      size: { width: 1536, height: 1024 },
    })
  }

  // ── Location image chains (mirrors LocationsView) ────────────────────────

  const generateLocation = async (target: Location) => {
    if (imageGen === undefined) return
    await imageGenJobs.createJob({
      prompt: locationPrompt(target, session.getProductionSettings().artStyle),
      targetAssetType: 'location_image',
      refId: target.id,
      binding: { entity: 'location', entityId: target.id, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const generateTopView = async (target: Location): Promise<string> => {
    if (imageGen === undefined || target.imageAssetId === undefined) {
      throw new Error('请先生成或上传堪景图')
    }
    const job = await imageGenJobs.createJob({
      prompt: locationTopViewPrompt(target, session.getProductionSettings().artStyle),
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: target.id,
      referenceAssetIds: [target.imageAssetId],
      binding: { entity: 'location', entityId: target.id, field: 'topViewAssetId' },
      size: { width: 1024, height: 1024 },
    })
    const completed = await waitForImageJob(imageGen, job)
    const assetId = completed.assetIds?.[0]
    if (assetId === undefined) throw new Error('俯视图生成完成但未返回图片')
    return assetId
  }

  const generateMultiView = async (target: Location) => {
    if (imageGen === undefined || target.imageAssetId === undefined) return
    const topViewAssetId = target.topViewAssetId ?? (await generateTopView(target))
    await imageGenJobs.createJob({
      prompt: locationPrompt(target, session.getProductionSettings().artStyle, true),
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: target.id,
      referenceAssetIds: [target.imageAssetId, topViewAssetId],
      binding: { entity: 'location', entityId: target.id, field: 'multiViewAssetId' },
      brief: {
        references: [`场地「${target.name}」堪景图`, `场地「${target.name}」俯视布局图`],
      },
      size: { width: 1024, height: 1024 },
    })
  }

  const submitTopView = (target: Location) => {
    void generateTopView(target).catch((error: unknown) => {
      toast.error('俯视图生成任务提交失败', {
        description: error instanceof Error ? error.message : '请稍后重试',
      })
    })
  }

  const submitMultiView = (target: Location) => {
    void generateMultiView(target).catch((error: unknown) => {
      toast.error('多视角生成任务提交失败', {
        description: error instanceof Error ? error.message : '请稍后重试',
      })
    })
  }

  const uploadTopView = async (target: Location, file: File) => {
    const { assetId } = await assetStore.upload(file, 'location_image')
    const current = entityStore.getLocation(target.id)
    if (!current) return
    const next = { ...current, topViewAssetId: assetId }
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
  }

  const deleteTopView = (target: Location) => {
    const current = entityStore.getLocation(target.id)
    if (!current) return
    const next = { ...current }
    delete next.topViewAssetId
    entityStore.upsertLocation(next)
  }

  const uploadMultiView = async (target: Location, file: File) => {
    const { assetId } = await assetStore.upload(file, 'location_image')
    const current = entityStore.getLocation(target.id)
    if (current) entityStore.upsertLocation({ ...current, multiViewAssetId: assetId })
  }

  const deleteMultiView = (target: Location) => {
    const current = entityStore.getLocation(target.id)
    if (!current) return
    const next = { ...current }
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
  }

  // ── Prop image chain (mirrors PropsView) ─────────────────────────────────

  /** 设定图链:点击直接以道具提示词生图,无弹窗(与 PropsView 一致)。
   *  binding 完成时服务端自动回填 imageAssetId(并回收旧图)。 */
  const generateProp = async () => {
    if (prop === undefined) return
    await imageGenJobs.createJob({
      prompt: propPrompt(prop),
      targetAssetType: 'prop_image',
      refId: prop.id,
      binding: { entity: 'prop', entityId: prop.id, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  // ── Item assembly ─────────────────────────────────────────────────────────

  const item = useMemo<EntityCardItem | null>(() => {
    if (kind === 'character') {
      if (character === undefined) return null
      const characterStats = stats.characters.get(character.id)
      const meta = profileMeta(character, t)
      const previewImages = [
        ...(character.avatarAssetId !== undefined
          ? [{ url: assetStore.url(character.avatarAssetId), alt: character.name }]
          : []),
        ...(character.stylingAssetId !== undefined
          ? [{ url: assetStore.url(character.stylingAssetId), alt: `${character.name}定妆照` }]
          : []),
        ...(character.stylingThreeViewAssetId !== undefined
          ? [
              {
                url: assetStore.url(character.stylingThreeViewAssetId),
                alt: `${character.name}三视图`,
              },
            ]
          : []),
      ]
      return {
        id: character.id,
        name: character.name,
        ...(meta !== undefined ? { meta } : {}),
        subtitle:
          character.bio !== undefined && character.bio !== '' ? character.bio : BIO_FALLBACK,
        stats: [
          { icon: Clapperboard, text: `${characterStats?.sceneCount ?? 0}` },
          { icon: MessageSquare, text: `${characterStats?.lineCount ?? 0}` },
        ],
        placeholderColor: characterColorHex(character.color) ?? FALLBACK_HEX,
        previewImages,
        look: {
          ...(character.stylingNote !== undefined ? { note: character.stylingNote } : {}),
          onNoteChange: (note) => {
            const current = entityStore.getCharacter(character.id)
            if (!current) return
            const next = { ...current }
            if (note.trim() === '') delete next.stylingNote
            else next.stylingNote = note
            entityStore.upsertCharacter(next)
          },
          ...(character.stylingAssetId !== undefined
            ? { imageUrl: assetStore.url(character.stylingAssetId) }
            : {}),
          ...(character.stylingThreeViewAssetId !== undefined
            ? { threeViewImageUrl: assetStore.url(character.stylingThreeViewAssetId) }
            : {}),
          // 定妆照链:需要先形象图作为参考图。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(stylingRefId(character.id)),
                  onGenerate: () => void generateStyling(character).catch(() => {}),
                  onRetry: () => {
                    const failedJob = stateForRef(stylingRefId(character.id)).failedJob
                    if (
                      failedJob?.request.binding?.entity === 'character' &&
                      failedJob.request.binding.field === 'stylingThreeViewAssetId'
                    ) {
                      void generateThreeView(character).catch(() => {})
                    } else {
                      void generateStyling(character).catch(() => {})
                    }
                  },
                  ...(character.avatarAssetId === undefined
                    ? { disabledHint: '先生成或上传形象图' }
                    : {}),
                },
              }
            : {}),
          // 三视图追加生成:已有定妆照后以它为参考图派生。
          ...(imageGen !== undefined && character.stylingAssetId !== undefined
            ? {
                threeViewGen: {
                  state: stateForRef(stylingRefId(character.id)),
                  onGenerate: () => void generateThreeView(character).catch(() => {}),
                },
              }
            : {}),
          ...(character.stylingThreeViewAssetId !== undefined
            ? { onThreeViewDelete: () => deleteThreeView(character.id) }
            : {}),
        },
        ...(character.avatarAssetId !== undefined
          ? { imageUrl: assetStore.url(character.avatarAssetId) }
          : {}),
        // 形象图链:点击直接以人物形象提示词生成。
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
    if (kind === 'location') {
      if (location === undefined) return null
      const locationStats = stats.locations.get(location.id)
      return {
        id: location.id,
        name: location.name,
        subtitle:
          location.description !== undefined && location.description !== ''
            ? location.description
            : '暂无场地描述…',
        stats: [
          { icon: Clapperboard, text: `${locationStats?.sceneCount ?? 0}` },
          { icon: Users, text: `${locationStats?.characterCount ?? 0}` },
        ],
        placeholderVariant: 'dashed',
        ...(location.imageAssetId !== undefined
          ? { imageUrl: assetStore.url(location.imageAssetId) }
          : {}),
        ...(imageGen !== undefined && location.imageAssetId !== undefined
          ? {
              topView: {
                ...(location.topViewAssetId !== undefined
                  ? { imageUrl: assetStore.url(location.topViewAssetId) }
                  : {}),
                onGenerate: () => submitTopView(location),
                onUpload: (file: File) => uploadTopView(location, file),
                ...(location.topViewAssetId !== undefined
                  ? { onDelete: () => deleteTopView(location) }
                  : {}),
              },
              multiView: {
                ...(location.multiViewAssetId !== undefined
                  ? { imageUrl: assetStore.url(location.multiViewAssetId) }
                  : {}),
                onGenerate: () => submitMultiView(location),
                onUpload: (file: File) => uploadMultiView(location, file),
                ...(location.multiViewAssetId !== undefined
                  ? { onDelete: () => deleteMultiView(location) }
                  : {}),
              },
            }
          : {}),
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(location.id),
                onGenerate: () => void generateLocation(location).catch(() => {}),
                onRetry: () => {
                  const failedJob = stateForRef(location.id).failedJob
                  if (
                    failedJob?.request.binding?.entity === 'location' &&
                    failedJob.request.binding.field === 'multiViewAssetId'
                  ) {
                    submitMultiView(location)
                  } else if (
                    failedJob?.request.binding?.entity === 'location' &&
                    failedJob.request.binding.field === 'topViewAssetId'
                  ) {
                    submitTopView(location)
                  } else {
                    void generateLocation(location).catch(() => {})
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
        meta: prop.category || '未分类',
        subtitle:
          prop.description !== undefined && prop.description !== ''
            ? prop.description
            : DESCRIPTION_FALLBACK,
        stats: [{ icon: Package, text: prop.category || '未分类' }],
        placeholderVariant: 'dashed',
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
  }, [kind, character, location, prop, stats, assetStore, imageGen, stateForRef, version, t, i18n.language])

  if (item === null) {
    // 实体已删除(失效引用):只给名字快照,不提供操作。
    return (
      <div
        className={`${props.className ?? ''} ${props.missingClassName ?? ''}`.trim()}
        data-testid={props.testId}
      >
        <div className="text-sm font-medium">{props.name ?? ''}</div>
        <div className="text-xs text-muted-foreground">
          该{kind === 'character' ? '人物' : kind === 'location' ? '场景' : '道具'}已被删除
        </div>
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
    if (kind === 'location') {
      const { assetId } = await assetStore.upload(file, 'location_image')
      const current = entityStore.getLocation(id as LocationId)
      if (!current) return
      const next = { ...current, imageAssetId: assetId }
      delete next.topViewAssetId
      delete next.multiViewAssetId
      entityStore.upsertLocation(next)
      return
    }
    try {
      const { assetId } = await assetStore.upload(file, 'prop_image')
      const current = entityStore.getProp(id as PropId)
      if (current) entityStore.upsertProp({ ...current, imageAssetId: assetId })
    } catch {
      toast.error('道具图片上传失败，请重试')
    }
  }

  const uploadLook = async (_item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'character_styling')
    const current = entityStore.getCharacter(id as CharacterId)
    if (!current) return
    entityStore.upsertCharacter({ ...current, stylingAssetId: assetId })
  }

  const deleteLook = () => {
    const current = entityStore.getCharacter(id as CharacterId)
    if (!current) return
    const next = { ...current }
    delete next.stylingAssetId
    delete next.stylingThreeViewAssetId
    entityStore.upsertCharacter(next)
  }

  const deleteMainImage = () => {
    if (kind === 'location') {
      const current = entityStore.getLocation(id as LocationId)
      if (!current) return
      const next = { ...current }
      delete next.imageAssetId
      delete next.topViewAssetId
      delete next.multiViewAssetId
      entityStore.upsertLocation(next)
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
    const next = { ...current }
    delete next.stylingThreeViewAssetId
    entityStore.upsertCharacter(next)
  }

  return (
    <div className={props.className} data-testid={props.testId}>
      <EntityCard
        item={item}
        onEdit={() => setEditing(true)}
        onUpload={uploadMain}
        {...(kind === 'character'
          ? { onUploadLook: uploadLook, onDeleteLook: deleteLook, onDeleteImage: deleteMainImage }
          : kind === 'location'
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
