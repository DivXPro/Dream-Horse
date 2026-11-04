import { useEffect, useMemo, useState } from 'react'
import { Clapperboard, MessageSquare, Package } from 'lucide-react'
import {
  characterColorHex,
  characterGenderLabel,
  computeDramaEntityStats,
} from '@dreamloom/script-core'
import type { Character, CharacterId, EntityDictionary, Prop, PropId } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { EntityCard } from './EntityCardGrid.js'
import type { EntityCardItem } from './EntityCardGrid.js'
import { EntityEditDrawer } from './EntityEditDrawer.js'
import { ImageGenDialog } from './ImageGenDialog.js'
import { avatarPrompt, propPrompt, stylingPrompt, stylingRefId } from './entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'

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

/** Laper 式档案行:性别 · 年龄 · 职业(与 CharactersView 同一口径)。 */
function profileMeta(character: Character): string | undefined {
  const parts = [
    character.gender !== undefined ? characterGenderLabel(character.gender) : undefined,
    character.age !== undefined ? `${character.age}岁` : undefined,
    character.occupation,
  ].filter((part) => part !== undefined && part !== '')
  return parts.length > 0 ? parts.join(' · ') : undefined
}

export function EntityMentionCard(props: EntityMentionCardProps) {
  const kind = props.kind ?? 'character'
  const id =
    kind === 'character'
      ? (props as { characterId: CharacterId }).characterId
      : (props as { propId: PropId }).propId
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const imageGenJobs = useImageGenJobs(imageGen ?? null)
  const { stateForRef } = imageGenJobs
  const [editing, setEditing] = useState(false)
  const [genOpen, setGenOpen] = useState(false)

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

  // ── Prop image chain (mirrors PropsView) ─────────────────────────────────

  const submitPropGen = async (prompt: string) => {
    if (prop === undefined) return
    // binding:完成时服务端自动回填 imageAssetId(并回收旧图)。
    await imageGenJobs.createJob({
      prompt,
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
      const meta = profileMeta(character)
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
        // 设定图链:点击打开提示词弹窗(与 PropsView 一致)。未配置
        // imageGen 时显式隐藏生图按钮。
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(prop.id),
                onGenerate: () => setGenOpen(true),
                onRetry: () => setGenOpen(true),
              },
            }
          : { hideGen: true }),
      }
    }
    return null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, character, prop, stats, assetStore, imageGen, stateForRef, version])

  if (item === null) {
    // 实体已删除(失效引用):只给名字快照,不提供操作。
    return (
      <div className="dl-entity-mention-card dl-entity-mention-card-missing" data-testid="dl-entity-mention-card">
        <div className="text-sm font-medium">{props.name}</div>
        <div className="text-xs text-muted-foreground">该{kind === 'character' ? '人物' : '道具'}已被删除</div>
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
    <div className="dl-entity-mention-card" data-testid="dl-entity-mention-card">
      <EntityCard
        item={item}
        onEdit={() => setEditing(true)}
        onUpload={uploadMain}
        {...(kind === 'character'
          ? { onUploadLook: uploadLook, onDeleteLook: deleteLook, onDeleteImage: deleteMainImage }
          : {})}
      />
      {editing && (
        <EntityEditDrawer
          kind={kind === 'character' ? 'character' : 'prop'}
          entityId={id}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(false)
          }}
        />
      )}
      {kind === 'prop' && genOpen && prop !== undefined && (
        <ImageGenDialog
          open
          onOpenChange={(open) => {
            if (!open) setGenOpen(false)
          }}
          title={`生成${prop.name}道具设定图`}
          defaultPrompt={propPrompt(prop)}
          onSubmit={submitPropGen}
        />
      )}
    </div>
  )
}
