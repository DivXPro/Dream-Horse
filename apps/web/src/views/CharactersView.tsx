import { useEffect, useMemo, useState } from 'react'
import { Atom, Clapperboard, MessageSquare, Plus, UserRound } from 'lucide-react'
import {
  characterColorHex,
  characterGenderLabel,
  computeDramaEntityStats,
} from '@dreamloom/script-core'
import type { Character, CharacterId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEmptyState } from '../components/EntityEmptyState.js'
import {
  ALL_EPISODES,
  EpisodeFilter,
  type EpisodeFilterValue,
} from '../components/EpisodeFilter.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { RelationGraph } from '../components/RelationGraph.js'
import { useAppRuntime } from '../runtime.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'

const BIO_FALLBACK = '暂无人物小传…'
const FALLBACK_HEX = '#64748b'

function presetHex(colorName: string): string {
  return characterColorHex(colorName) ?? FALLBACK_HEX
}

/** Laper 式档案行:性别 · 年龄 · 职业,叠在卡片色块的名字下方。 */
function profileMeta(character: Character): string | undefined {
  const parts = [
    character.gender !== undefined ? characterGenderLabel(character.gender) : undefined,
    character.age !== undefined ? `${character.age}岁` : undefined,
    character.occupation,
  ].filter((part) => part !== undefined && part !== '')
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/**
 * refId conventions for the character image chains: the avatar (形象图) chain
 * indexes jobs by the bare characterId; the 定妆照 chain (single view and its
 * 三视图 follow-up share one job slot) appends a suffix so the two chains
 * never share job state on one card.
 */
const stylingRefId = (characterId: string) => `${characterId}:styling`

/** 形象图提示词预填:外貌描写优先,兜底名字 + 通用句式。 */
function avatarPrompt(character: Character): string {
  return character.appearance !== undefined && character.appearance.trim() !== ''
    ? character.appearance
    : `${character.name}的人物形象照`
}

/** 定妆照提示词预填:单人(锁定造型)/ 三视图(追加转绘)两种句式,再拼外貌 + 服化道描述。 */
function stylingPrompt(character: Character, threeView: boolean): string {
  return [
    threeView
      ? `${character.name}三视图定妆照,同一画面中恰好呈现同一角色的三个完整全身像,从左到右依次为正面、侧面、背面,每个视角独立分区且无重叠,身体完整无裁切,纯色背景,禁止只生成两人或缺失视角`
      : `${character.name}单人定妆照,全身立绘,正面,纯色背景`,
    character.appearance,
    character.stylingNote !== undefined && character.stylingNote !== ''
      ? `服化道:${character.stylingNote}`
      : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}

/**
 * Characters overview: Laper-style cards (media block with overlaid
 * name/profile, icon stats, excerpt), palette-assigned creation, and
 * end-to-end avatar upload. Prop-less by contract — everything comes from
 * AppRuntimeContext. The 关系图谱 tab renders RelationGraph over orphaned-safe
 * edges (relations outlive their entities, so dangling endpoints are filtered
 * here); node click reuses the editingId drawer wiring.
 */
export function CharactersView() {
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)
  const imageGenJobs = useImageGenJobs(imageGen ?? null)
  const { stateForRef } = imageGenJobs

  // Version-counter subscription (same pattern as useScriptProjection): any
  // entity-store or session write bumps the version, and the derived
  // characters/stats memos recompute. getSnapshot stays referentially stable
  // between bumps, so React never loops on freshly-derived objects.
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

  const characters = useMemo(() => entityStore.getCharacters(), [entityStore, version])
  const stats = useMemo(
    () => computeDramaEntityStats(session),
    // version is the invalidation signal for session-derived data.
    [session, version],
  )

  const episodes = useMemo(
    () =>
      session.getEpisodeIds().map((id) => ({
        id,
        title: session.getEpisodeTitle(id) ?? '未命名',
      })),
    // version is the invalidation signal for episode metadata.
    [session, version],
  )

  // 选中的剧集可能在写作页被删除：自动回退「全部剧集」。
  useEffect(() => {
    if (episodeFilter === ALL_EPISODES) return
    if (episodes.some((episode) => episode.id === episodeFilter)) return
    setEpisodeFilter(ALL_EPISODES)
  }, [episodeFilter, episodes])

  // 只过滤列表；卡片上的场/句徽章仍用全剧 stats。
  const visibleCharacters = useMemo(() => {
    if (episodeFilter === ALL_EPISODES) return characters
    return characters.filter(
      (character) =>
        stats.characters
          .get(character.id)
          ?.scenes.some((scene) => scene.episodeId === episodeFilter) ?? false,
    )
  }, [characters, stats, episodeFilter])

  const filteredEmptyTitle =
    episodeFilter === ALL_EPISODES
      ? undefined
      : (episodes.find((episode) => episode.id === episodeFilter)?.title ?? '该集')

  // 生成结果的字段回填在服务端完成(job binding,见 imagegen/binding.ts),
  // SSE 广播触发 entityStore.refresh 后新图自然出现;本视图只渲染字段。

  const items = useMemo<EntityCardItem[]>(
    () =>
      visibleCharacters.map((character) => {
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
            ? [{ url: assetStore.url(character.stylingThreeViewAssetId), alt: `${character.name}三视图` }]
            : []),
        ]
        return {
          id: character.id,
          name: character.name,
          ...(meta !== undefined ? { meta } : {}),
          subtitle:
            character.bio !== undefined && character.bio !== '' ? character.bio : BIO_FALLBACK,
          // 纯数字统计:场/句的单位由图标(场记板/对白气泡)表达,不再带单位词。
          stats: [
            { icon: Clapperboard, text: `${characterStats?.sceneCount ?? 0}` },
            { icon: MessageSquare, text: `${characterStats?.lineCount ?? 0}` },
          ],
          placeholderColor: presetHex(character.color),
          previewImages,
          look: {
            ...(character.stylingNote !== undefined ? { note: character.stylingNote } : {}),
            // 卡片上直接编辑服化道描述:停顿自动保存,语义与抽屉一致(空串删字段)。
            onNoteChange: (note) => {
              const next = { ...character }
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
            // 定妆照链:需要先形象图作为参考图。点击直接生成单人定妆照,不弹窗。
            ...(imageGen !== undefined
              ? {
                  gen: {
                    state: stateForRef(stylingRefId(character.id)),
                    // 定妆照链:需要先形象图作为参考图。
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
            // 三视图追加生成:已有定妆照后以它为参考图派生,配对保留。
            ...(imageGen !== undefined && character.stylingAssetId !== undefined
              ? {
                  threeViewGen: {
                    state: stateForRef(stylingRefId(character.id)),
                    onGenerate: () => void generateThreeView(character).catch(() => {}),
                  },
                }
              : {}),
            ...(character.stylingThreeViewAssetId !== undefined
              ? { onThreeViewDelete: () => deleteThreeView(character) }
              : {}),
          },
          ...(character.avatarAssetId !== undefined
            ? { imageUrl: assetStore.url(character.avatarAssetId) }
            : {}),
          // 形象图链:点击直接以人物形象提示词生成,不弹窗。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(character.id),
                  onGenerate: () => void generateAvatar(character).catch(() => {}),
                },
              }
            : {}),
        }
      }),
    [visibleCharacters, stats, assetStore, imageGen, stateForRef],
  )

  const graphNodes = useMemo(
    () =>
      characters.map((character) => ({
        id: character.id,
        name: character.name,
        color: presetHex(character.color),
        // 节点卡有形象图铺图,无图回落人物色(组件侧兜底)。
        ...(character.avatarAssetId !== undefined
          ? { imageUrl: assetStore.url(character.avatarAssetId) }
          : {}),
      })),
    [characters, assetStore],
  )
  const graphEdges = useMemo(() => {
    // 关系可以因实体删除而孤儿化（不级联删除）——这里过滤掉悬空端点。
    const ids = new Set(characters.map((character) => character.id))
    return entityStore
      .getCharacterRelations()
      .filter((relation) => ids.has(relation.fromId) && ids.has(relation.toId))
      .map((relation) => ({
        id: relation.id,
        fromId: relation.fromId,
        toId: relation.toId,
        label: relation.label,
      }))
    // version is the invalidation signal for entity-store relations.
  }, [entityStore, characters, version])

  const createCharacter = () => {
    setCreating(true)
    setEditingId(null)
  }

  const uploadAvatar = async (item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'character_avatar')
    const character = entityStore.getCharacter(item.id as CharacterId)
    if (!character) return
    entityStore.upsertCharacter({ ...character, avatarAssetId: assetId })
  }

  const uploadStyling = async (item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'character_styling')
    const character = entityStore.getCharacter(item.id as CharacterId)
    if (!character) return
    entityStore.upsertCharacter({ ...character, stylingAssetId: assetId })
  }

  /** 删除定妆照:配对的三视图一并删除(母图没了,派生图失去依据)。 */
  const deleteStyling = (item: EntityCardItem) => {
    const character = entityStore.getCharacter(item.id as CharacterId)
    if (!character) return
    const next = { ...character }
    delete next.stylingAssetId
    delete next.stylingThreeViewAssetId
    entityStore.upsertCharacter(next)
  }

  /** 删除三视图:只清派生图,单人定妆照(母图)保留,可随时重抽。 */
  const deleteThreeView = (character: Character) => {
    const current = entityStore.getCharacter(character.id)
    if (!current) return
    const next = { ...current }
    delete next.stylingThreeViewAssetId
    entityStore.upsertCharacter(next)
  }

  /** 删除形象图:只清形象图,定妆照/三视图保留(生图参考换图后仍可重抽)。 */
  const deleteAvatar = (item: EntityCardItem) => {
    const character = entityStore.getCharacter(item.id as CharacterId)
    if (!character) return
    const next = { ...character }
    delete next.avatarAssetId
    entityStore.upsertCharacter(next)
  }

  const handleDrawerClose = () => {
    setEditingId(null)
    setCreating(false)
  }

  /** 形象图链:点击直接以人物形象提示词生图(text-to-image),无弹窗。
   *  binding 声明完成时服务端自动回填 avatarAssetId(并回收旧图)。 */
  const generateAvatar = async (character: Character) => {
    if (imageGen === undefined) return
    await imageGenJobs.createJob({
      prompt: avatarPrompt(character),
      targetAssetType: 'character_avatar',
      refId: character.id,
      binding: { entity: 'character', entityId: character.id, field: 'avatarAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  /** 定妆照链:以形象图为参考图生成单人定妆照(image-to-image),无弹窗。
   *  先锁定服装造型,用户确认后可再追加生成三视图(见 generateThreeView)。
   *  binding 声明完成时服务端自动回填 stylingAssetId。 */
  const generateStyling = async (character: Character) => {
    if (imageGen === undefined || character.avatarAssetId === undefined) return
    const refId = stylingRefId(character.id)
    await imageGenJobs.createJob({
      prompt: stylingPrompt(character, false),
      mode: 'image_to_image',
      targetAssetType: 'character_styling',
      refId,
      referenceAssetIds: [character.avatarAssetId],
      binding: { entity: 'character', entityId: character.id, field: 'stylingAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  /** 三视图追加生成:以当前定妆照为参考图派生三视图(正面/侧面/背面),
   *  回填独立的 stylingThreeViewAssetId —— 与单人定妆照配对保留,不顶替。
   *  造型已在单人定妆照里锁定,模型只需转绘视角,一致性优于直接发明。 */
  const generateThreeView = async (character: Character) => {
    if (imageGen === undefined || character.stylingAssetId === undefined) return
    const refId = stylingRefId(character.id)
    await imageGenJobs.createJob({
      prompt: stylingPrompt(character, true),
      mode: 'image_to_image',
      targetAssetType: 'character_styling',
      refId,
      referenceAssetIds: [character.stylingAssetId],
      binding: { entity: 'character', entityId: character.id, field: 'stylingThreeViewAssetId' },
      size: { width: 1536, height: 1024 },
    })
  }

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="characters-view">
      <div className="relative flex items-center justify-between border-b border-border px-6 py-3">
        <TabsList className="absolute left-1/2 h-11 -translate-x-1/2 rounded-lg border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <UserRound data-icon="inline-start" />
            总览
          </TabsTrigger>
          <TabsTrigger value="relations" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <Atom data-icon="inline-start" />
            关系图谱
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-2">
          <EpisodeFilter
            episodes={episodes}
            value={episodeFilter}
            onValueChange={setEpisodeFilter}
          />
          <Button size="sm" onClick={createCharacter}>
            <Plus data-icon="inline-start" />
            新建角色
          </Button>
        </div>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        {visibleCharacters.length === 0 ? (
          filteredEmptyTitle !== undefined ? (
            <EntityEmptyState
              kind="character"
              title={`《${filteredEmptyTitle}》暂无出场角色`}
              description="当前筛选下没有角色，可切换其他剧集继续查看。"
            />
          ) : (
            <EntityEmptyState
              kind="character"
              title="角色，从这里登场"
              description="创建角色，记录形象、小传与服化道，让故事中的人物逐渐清晰。"
              actionLabel="新建角色"
              onAction={createCharacter}
            />
          )
        ) : (
          <EntityCardGrid
            items={items}
            onEdit={(item) => setEditingId(item.id)}
            onUpload={uploadAvatar}
            onUploadLook={uploadStyling}
            onDeleteLook={deleteStyling}
            onDeleteImage={deleteAvatar}
          />
        )}
      </TabsContent>
      <TabsContent value="relations" className="relative flex-1 overflow-hidden p-6">
        <RelationGraph nodes={graphNodes} edges={graphEdges} onNodeClick={setEditingId} />
      </TabsContent>
      {editingId !== null && (
        <EntityEditDrawer
          kind="character"
          entityId={editingId}
          open
          onOpenChange={(open) => {
            if (!open) handleDrawerClose()
          }}
        />
      )}
      {creating && (
        <EntityEditDrawer
          kind="character"
          isNew
          open
          onOpenChange={(open) => {
            if (!open) handleDrawerClose()
          }}
        />
      )}
    </Tabs>
  )
}
