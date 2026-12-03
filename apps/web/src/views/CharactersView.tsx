import { useEffect, useMemo, useState } from 'react'
import { Atom, FilmSlate as Clapperboard, ChatText as MessageSquare, Plus, UsersThree } from '@phosphor-icons/react'
import {
  CHARACTER_GENDER_OPTIONS,
  characterColorHex,
  characterLookJobRefId,
  computeDramaEntityStats,
  getInteractiveFlowSceneIds,
} from '@dreamloom/script-core'
import type { Character, CharacterGender, CharacterId } from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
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
import { avatarPrompt } from '../components/entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '../i18n/index.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { characterImageSlots, useEntityImageHistory } from '../imagegen/useEntityImageHistory.js'
import { isThreeViewImageBinding } from '../imagegen/api.js'
import { characterLookAssetId, saveCharacterStylingNote, updateCharacterLook } from '../entities/character-look.js'
import { ALL_FLOWS, FlowFilter } from '../interactive/FlowFilter.js'
import { useInteractiveLabels } from '../interactive/interactive-labels.js'

const FALLBACK_HEX = '#64748b'

function presetHex(colorName: string): string {
  return characterColorHex(colorName) ?? FALLBACK_HEX
}

/** gender 值 → 语言包 key(CHARACTER_GENDER_OPTIONS 是 value→labelKey 的映射表)。 */
function genderLabelKey(value: CharacterGender): string {
  return CHARACTER_GENDER_OPTIONS.find((option) => option.value === value)?.labelKey ?? value
}

/** Laper 式档案行:性别 · 年龄 · 职业,叠在卡片色块的名字下方。 */
function profileMeta(character: Character, tLabel: TFunction): string | undefined {
  const parts = [
    character.gender !== undefined ? tLabel(genderLabelKey(character.gender)) : undefined,
    character.age !== undefined
      ? tLabel('script.mentionCard.ageUnit', { age: character.age })
      : undefined,
    character.occupation,
  ].filter((part) => part !== undefined && part !== '')
  return parts.length > 0 ? parts.join(' · ') : undefined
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
  const { t, i18n } = useTranslation()
  const interactiveLabels = useInteractiveLabels()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [scopeFilter, setScopeFilter] = useState<string>(ALL_EPISODES)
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
  const interactiveProject = useMemo(() => session.getInteractiveProject(), [session, version])
  const imageHistory = useEntityImageHistory('character', characters, characterImageSlots)
  const stats = useMemo(
    () => computeDramaEntityStats(session),
    // version is the invalidation signal for session-derived data.
    [session, version],
  )

  const episodes = useMemo(
    () =>
      session.getEpisodeIds().map((id) => ({
        id,
        title: session.getEpisodeTitle(id) ?? t('entity.views.unnamedEpisode'),
      })),
    // version is the invalidation signal for episode metadata; t for UI language.
    [session, version, t],
  )
  const flowOptions = useMemo(
    () => interactiveProject?.flows.map((flow) => ({ id: flow.id, title: flow.name })) ?? [],
    [interactiveProject],
  )
  const filterOptions = interactiveProject ? flowOptions : episodes

  // 选中的剧集/流程可能在写作页被删除：自动回退「全部」。
  useEffect(() => {
    if (scopeFilter === ALL_EPISODES) return
    if (filterOptions.some((option) => option.id === scopeFilter)) return
    setScopeFilter(ALL_EPISODES)
  }, [filterOptions, scopeFilter])

  const scopeSceneIds = useMemo(
    () => interactiveProject && scopeFilter !== ALL_FLOWS
      ? getInteractiveFlowSceneIds(interactiveProject, scopeFilter)
      : undefined,
    [interactiveProject, scopeFilter],
  )

  // 只过滤列表；卡片上的场/句徽章仍用全剧 stats。
  const visibleCharacters = useMemo(() => {
    if (scopeFilter === ALL_EPISODES) return characters
    return characters.filter((character) => {
      const scenes = stats.characters.get(character.id)?.scenes ?? []
      return scopeSceneIds
        ? scenes.some((scene) => scopeSceneIds.has(scene.sceneId))
        : scenes.some((scene) => scene.episodeId === scopeFilter)
    })
  }, [characters, stats, scopeFilter, scopeSceneIds])

  const filteredEmptyTitle =
    scopeFilter === ALL_EPISODES
      ? undefined
      : (filterOptions.find((option) => option.id === scopeFilter)?.title ?? t('entity.views.episodeFallback'))

  // 生成结果的字段回填在服务端完成(job binding,见 imagegen/binding.ts),
  // SSE 广播触发 entityStore.refresh 后新图自然出现;本视图只渲染字段。

  const items = useMemo<EntityCardItem[]>(
    () =>
      visibleCharacters.map((character) => {
        const characterStats = stats.characters.get(character.id)
        const meta = profileMeta(character, t)
        const referenceAssetId = characterLookAssetId(character, 'reference')
        const threeViewAssetId = characterLookAssetId(character, 'three_view')
        const previewImages = [
          ...(character.avatarAssetId !== undefined
            ? [{ url: assetStore.url(character.avatarAssetId), alt: character.name, role: 'frontal' as const }]
            : []),
          ...(referenceAssetId !== undefined
            ? [{ url: assetStore.url(referenceAssetId), alt: t('script.mentionCard.stylingAlt', { name: character.name }), role: 'reference' as const }]
            : []),
          ...(threeViewAssetId !== undefined
            ? [{ url: assetStore.url(threeViewAssetId), alt: t('script.mentionCard.threeViewAlt', { name: character.name }), role: 'three_view' as const }]
            : []),
        ]
        return {
          id: character.id,
          imageHistory: imageHistory.get(character.id) ?? {},
          name: character.name,
          ...(meta !== undefined ? { meta } : {}),
          subtitle:
            character.bio !== undefined && character.bio !== ''
              ? character.bio
              : t('script.mentionCard.bioFallback'),
          // 纯数字统计:场/句的单位由图标(场记板/对白气泡)表达,不再带单位词。
          stats: [
            { icon: Clapperboard, text: `${characterStats?.sceneCount ?? 0}` },
            { icon: MessageSquare, text: `${characterStats?.lineCount ?? 0}` },
          ],
          placeholderColor: presetHex(character.color),
          previewImages,
          collectionTitle: character.look?.name ? `${character.name} · ${character.look.name}` : character.name,
          look: {
            ...(character.look?.stylingNote !== undefined ? { note: character.look.stylingNote } : {}),
            // 卡片上直接编辑服化道描述:停顿自动保存,语义与抽屉一致(空串删字段)。
            onNoteChange: (note) => saveCharacterStylingNote(entityStore, character.id, note),
            ...(referenceAssetId !== undefined
              ? { imageUrl: assetStore.url(referenceAssetId) }
              : {}),
            ...(threeViewAssetId !== undefined
              ? { threeViewImageUrl: assetStore.url(threeViewAssetId) }
              : {}),
            // 定妆照链:需要先形象图作为参考图。点击直接生成单人定妆照,不弹窗。
            ...(imageGen !== undefined
              ? {
                  gen: {
                    state: stateForRef(characterLookJobRefId(character.id)),
                    // 定妆照链:需要先形象图作为参考图。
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
            // 三视图追加生成:已有定妆照后以它为参考图派生,配对保留。
            ...(imageGen !== undefined && referenceAssetId !== undefined
              ? {
                  threeViewGen: {
                    state: stateForRef(characterLookJobRefId(character.id)),
                    onGenerate: () => void generateThreeView(character).catch(() => {}),
                  },
                }
              : {}),
            ...(threeViewAssetId !== undefined
              ? { onThreeViewDelete: () => deleteThreeView(character) }
              : {}),
          },
          ...(character.avatarAssetId !== undefined
            ? { imageUrl: assetStore.url(character.avatarAssetId) }
            : {}),
          // 形象图链:点击直接以角色形象提示词生成,不弹窗。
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
    [visibleCharacters, stats, assetStore, imageGen, stateForRef, imageHistory, t, i18n.language],
  )

  const graphNodes = useMemo(
    () =>
      characters.map((character) => ({
        id: character.id,
        name: character.name,
        color: presetHex(character.color),
        // 节点卡有形象图铺图,无图回落角色色(组件侧兜底)。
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
    entityStore.upsertCharacter(updateCharacterLook(character, {
      asset: { assetId, role: 'reference' },
      removeAssetRoles: ['three_view'],
    }))
  }

  /** 删除定妆照:配对的三视图一并删除(母图没了,派生图失去依据)。 */
  const deleteStyling = (item: EntityCardItem) => {
    const character = entityStore.getCharacter(item.id as CharacterId)
    if (!character) return
    entityStore.upsertCharacter(updateCharacterLook(character, { removeAssetRoles: ['reference', 'three_view'] }))
  }

  /** 删除三视图:只清派生图,单人定妆照(母图)保留,可随时重抽。 */
  const deleteThreeView = (character: Character) => {
    const current = entityStore.getCharacter(character.id)
    if (!current) return
    entityStore.upsertCharacter(updateCharacterLook(current, { removeAssetRoles: ['three_view'] }))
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

  /** 形象图链:点击直接以角色形象提示词生图(text-to-image),无弹窗。
   *  任务完成后服务端更新 avatarAssetId，并将产物保存在角色形象图的历史中。 */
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
   *  binding 声明完成时服务端自动回填默认造型定妆照。 */
  const generateStyling = async (character: Character) => {
    if (imageGen === undefined || character.avatarAssetId === undefined) return
    await imageGenJobs.createLookJob(
      { characterId: character.id, kind: 'styling' },
      () => entityStore.waitForImageEntityWrites?.('character', character.id),
    )
  }

  /** 三视图追加生成:以当前定妆照为参考图派生三视图(正面/侧面/背面),
   *  回填默认造型三视图 —— 与单人定妆照配对保留,不顶替。
   *  造型已在单人定妆照里锁定,模型只需转绘视角,一致性优于直接发明。 */
  const generateThreeView = async (character: Character) => {
    const referenceAssetId = characterLookAssetId(character, 'reference')
    if (imageGen === undefined || referenceAssetId === undefined) return
    await imageGenJobs.createLookJob(
      { characterId: character.id, kind: 'three_view' },
      () => entityStore.waitForImageEntityWrites?.('character', character.id),
    )
  }

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="characters-view">
      <div className="relative flex items-center justify-between border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-lg border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <UsersThree data-icon="inline-start" />
            {t('entity.views.tabs.overview')}
          </TabsTrigger>
          <TabsTrigger value="relations" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <Atom data-icon="inline-start" />
            {t('entity.views.tabs.relations')}
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-2">
          {interactiveProject ? (
            <FlowFilter
              flows={interactiveProject.flows}
              value={scopeFilter}
              onValueChange={setScopeFilter}
            />
          ) : (
            <EpisodeFilter
              episodes={episodes}
              value={scopeFilter as EpisodeFilterValue}
              onValueChange={setScopeFilter}
            />
          )}
          <Button size="sm" variant="accent" className="h-8 px-4" onClick={createCharacter}>
            <Plus data-icon="inline-start" />
            {t('entity.drawer.newTitle.character')}
          </Button>
        </div>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        {visibleCharacters.length === 0 ? (
          filteredEmptyTitle !== undefined ? (
            <EntityEmptyState
              kind="character"
              title={t('entity.views.filteredEmpty.characterTitle', { title: filteredEmptyTitle })}
              description={interactiveProject
                ? interactiveLabels.filteredEmptyCharacterDescription
                : t('entity.views.filteredEmpty.characterDescription')}
            />
          ) : (
            <EntityEmptyState
              kind="character"
              title={t('entity.views.empty.character.title')}
              description={t('entity.views.empty.character.description')}
              actionLabel={t('entity.drawer.newTitle.character')}
              onAction={createCharacter}
            />
          )
        ) : (
          <EntityCardGrid
            items={items}
            inpaint={{ kind: 'character', jobs: imageGenJobs }}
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
