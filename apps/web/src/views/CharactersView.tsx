import { useEffect, useMemo, useState } from 'react'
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
import { RelationGraph } from '../components/RelationGraph.js'
import { useAppRuntime } from '../runtime.js'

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
 * Characters overview: Laper-style cards (media block with overlaid
 * name/profile, icon stats, excerpt), palette-assigned creation, and
 * end-to-end avatar upload. Prop-less by contract — everything comes from
 * AppRuntimeContext. The 关系图谱 tab renders RelationGraph over orphaned-safe
 * edges (relations outlive their entities, so dangling endpoints are filtered
 * here); node click reuses the editingId drawer wiring.
 */
export function CharactersView() {
  const { session, entityStore, assetStore } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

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
            ...(character.stylingAssetId !== undefined
              ? { imageUrl: assetStore.url(character.stylingAssetId) }
              : {}),
          },
          ...(character.avatarAssetId !== undefined
            ? { imageUrl: assetStore.url(character.avatarAssetId) }
            : {}),
        }
      }),
    [characters, stats, assetStore],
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
    </Tabs>
  )
}
