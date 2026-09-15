import { useEffect, useMemo, useRef, useState } from 'react'
import { Atom, Clapperboard, MessageSquare, Plus, UserRound } from 'lucide-react'
import {
  characterColorHex,
  characterGenderLabel,
  computeWorkspaceEntityStats,
} from '@dreamloom/script-core'
import type { Character, CharacterId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { ImageGenDialog } from '../components/ImageGenDialog.js'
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
 * indexes jobs by the bare characterId; the 定妆照 (三视图) chain appends a
 * suffix so the two chains never share job state on one card.
 */
const stylingRefId = (characterId: string) => `${characterId}:styling`

/** 形象图提示词预填:外貌描写优先,兜底名字 + 通用句式。 */
function avatarPrompt(character: Character): string {
  return character.appearance !== undefined && character.appearance.trim() !== ''
    ? character.appearance
    : `${character.name}的人物形象照`
}

/** 定妆照提示词预填:三视图模板 + 外貌 + 服化道描述。 */
function stylingPrompt(character: Character): string {
  return [
    `${character.name}三视图定妆照(正面、侧面、背面),全身立绘,纯色背景`,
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
  const [genTarget, setGenTarget] = useState<{ kind: 'avatar' | 'styling'; id: CharacterId } | null>(
    null,
  )
  const imageGenJobs = useImageGenJobs(imageGen ?? null)
  const { stateForRef } = imageGenJobs
  // Jobs started by this view session (refId → jobId): their results always
  // auto-apply; older/other-tab jobs only fill an empty slot (never overwrite
  // an uploaded or previously applied image).
  const startedGenJobs = useRef(new Map<string, string>())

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
    () => computeWorkspaceEntityStats(session),
    // version is the invalidation signal for session-derived data.
    [session, version],
  )

  // Apply finished generations to the character records. A generation fills
  // an empty slot automatically; it only REPLACES an existing image when the
  // job was started from this view (startedGenJobs), so uploads and images
  // applied elsewhere are never clobbered by a stale job list.
  useEffect(() => {
    for (const character of characters) {
      const avatar = stateForRef(character.id)
      const styling = stateForRef(stylingRefId(character.id))
      let next = character
      if (
        avatar.assetId !== null &&
        (character.avatarAssetId === undefined ||
          startedGenJobs.current.get(character.id) === avatar.succeededJobId) &&
        character.avatarAssetId !== avatar.assetId
      ) {
        next = { ...next, avatarAssetId: avatar.assetId }
      }
      if (
        styling.assetId !== null &&
        (character.stylingAssetId === undefined ||
          startedGenJobs.current.get(stylingRefId(character.id)) === styling.succeededJobId) &&
        character.stylingAssetId !== styling.assetId
      ) {
        next = { ...next, stylingAssetId: styling.assetId }
      }
      if (next !== character) entityStore.upsertCharacter(next)
    }
  }, [characters, stateForRef, entityStore])

  const items = useMemo<EntityCardItem[]>(
    () =>
      characters.map((character) => {
        const characterStats = stats.characters.get(character.id)
        const meta = profileMeta(character)
        return {
          id: character.id,
          name: character.name,
          ...(meta !== undefined ? { meta } : {}),
          subtitle:
            character.bio !== undefined && character.bio !== '' ? character.bio : BIO_FALLBACK,
          stats: [
            { icon: Clapperboard, text: `${characterStats?.sceneCount ?? 0}场` },
            { icon: MessageSquare, text: `${characterStats?.lineCount ?? 0}句` },
          ],
          placeholderColor: presetHex(character.color),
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
            // 定妆照链(三视图):需要先形象图作为参考图。
            ...(imageGen !== undefined
              ? {
                  gen: {
                    state: stateForRef(stylingRefId(character.id)),
                    onGenerate: () =>
                      setGenTarget({ kind: 'styling', id: character.id }),
                    ...(character.avatarAssetId === undefined
                      ? { disabledHint: '先生成或上传形象图' }
                      : {}),
                  },
                }
              : {}),
          },
          ...(character.avatarAssetId !== undefined
            ? { imageUrl: assetStore.url(character.avatarAssetId) }
            : {}),
          // 形象图链。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(character.id),
                  onGenerate: () => setGenTarget({ kind: 'avatar', id: character.id }),
                },
              }
            : {}),
        }
      }),
    [characters, stats, assetStore, imageGen, stateForRef],
  )

  const graphNodes = useMemo(
    () =>
      characters.map((character) => ({
        id: character.id,
        name: character.name,
        color: presetHex(character.color),
      })),
    [characters],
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

  const uploadAvatar = (item: EntityCardItem, file: File) => {
    void (async () => {
      const { assetId } = await assetStore.upload(file, 'character_avatar')
      const character = entityStore.getCharacter(item.id as CharacterId)
      if (!character) return
      entityStore.upsertCharacter({ ...character, avatarAssetId: assetId })
    })()
  }

  const uploadStyling = (item: EntityCardItem, file: File) => {
    void (async () => {
      const { assetId } = await assetStore.upload(file, 'character_styling')
      const character = entityStore.getCharacter(item.id as CharacterId)
      if (!character) return
      entityStore.upsertCharacter({ ...character, stylingAssetId: assetId })
    })()
  }

  const deleteStyling = (item: EntityCardItem) => {
    const character = entityStore.getCharacter(item.id as CharacterId)
    if (!character) return
    const next = { ...character }
    delete next.stylingAssetId
    entityStore.upsertCharacter(next)
  }

  const handleDrawerClose = () => {
    setEditingId(null)
    setCreating(false)
  }

  const genCharacter = genTarget !== null ? entityStore.getCharacter(genTarget.id) : undefined

  /** Submit the 生图 dialog: avatar chain is text-to-image; the 定妆照 chain
   * sends the avatar as reference (image-to-image 三视图). */
  const submitGen = async (prompt: string) => {
    if (genTarget === null) return
    const character = entityStore.getCharacter(genTarget.id)
    if (!character) return
    if (genTarget.kind === 'avatar') {
      const job = await imageGenJobs.createJob({
        prompt,
        targetAssetType: 'character_avatar',
        refId: genTarget.id,
        size: { width: 1024, height: 1024 },
      })
      startedGenJobs.current.set(genTarget.id, job.id)
    } else {
      if (character.avatarAssetId === undefined) return
      const refId = stylingRefId(genTarget.id)
      const job = await imageGenJobs.createJob({
        prompt,
        mode: 'image_to_image',
        targetAssetType: 'character_styling',
        refId,
        referenceAssetIds: [character.avatarAssetId],
        size: { width: 1024, height: 1024 },
      })
      startedGenJobs.current.set(refId, job.id)
    }
  }

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="characters-view">
      <div className="relative flex items-center justify-between border-b border-border px-6 py-3">
        <h1 className="flex items-baseline gap-2 text-base font-semibold">
          角色
          <span className="text-sm font-normal text-muted-foreground">{characters.length}</span>
        </h1>
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-full border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-full px-3 text-xs">
            <UserRound data-icon="inline-start" />
            总览
          </TabsTrigger>
          <TabsTrigger value="relations" className="rounded-full px-3 text-xs">
            <Atom data-icon="inline-start" />
            关系图谱
          </TabsTrigger>
        </TabsList>
        <Button size="sm" onClick={createCharacter}>
          <Plus data-icon="inline-start" />
          新建角色
        </Button>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        <EntityCardGrid
          items={items}
          onEdit={(item) => setEditingId(item.id)}
          onUpload={uploadAvatar}
          onUploadLook={uploadStyling}
          onDeleteLook={deleteStyling}
        />
      </TabsContent>
      <TabsContent value="relations" className="relative flex-1 overflow-hidden p-6">
        <RelationGraph nodes={graphNodes} edges={graphEdges} onNodeClick={setEditingId} />
        {graphEdges.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <p className="text-sm text-muted-foreground">暂无关系，去编辑角色添加</p>
          </div>
        )}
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
      {genTarget !== null && genCharacter !== undefined && (
        <ImageGenDialog
          open
          onOpenChange={(open) => {
            if (!open) setGenTarget(null)
          }}
          title={genTarget.kind === 'avatar' ? `生成${genCharacter.name}形象图` : `生成${genCharacter.name}定妆照`}
          description={
            genTarget.kind === 'styling'
              ? '以形象图为参考图,生成正面/侧面/背面三视图定妆照。'
              : undefined
          }
          defaultPrompt={
            genTarget.kind === 'avatar' ? avatarPrompt(genCharacter) : stylingPrompt(genCharacter)
          }
          onSubmit={submitGen}
        />
      )}
    </Tabs>
  )
}
