import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import {
  CHARACTER_COLOR_PRESETS,
  DEFAULT_CHARACTER_COLOR,
  computeEntityStats,
  createId,
} from '@dreamloom/script-core'
import type { Character, CharacterId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { RelationGraph } from '../components/RelationGraph.js'
import { useAppRuntime } from '../runtime.js'

const EPISODE_ID = 'episode_001'
const BIO_FALLBACK = '暂无人物小传…'
const FALLBACK_HEX = '#64748b'

function presetHex(colorName: string): string {
  return CHARACTER_COLOR_PRESETS.find((preset) => preset.name === colorName)?.hex ?? FALLBACK_HEX
}

/**
 * Characters overview: stat-badged card grid, palette-assigned creation, and
 * end-to-end avatar upload. Prop-less by contract — everything comes from
 * AppRuntimeContext. The 关系图谱 tab renders RelationGraph over orphaned-safe
 * edges (relations outlive their entities, so dangling endpoints are filtered
 * here); node click reuses the editingId drawer wiring.
 */
export function CharactersView() {
  const { session, entityStore, assetStore } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)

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
    () => computeEntityStats(session, EPISODE_ID),
    // version is the invalidation signal for session-derived data.
    [session, version],
  )

  const items = useMemo<EntityCardItem[]>(
    () =>
      characters.map((character) => {
        const characterStats = stats.characters.get(character.id)
        return {
          id: character.id,
          name: character.name,
          subtitle:
            character.bio !== undefined && character.bio !== '' ? character.bio : BIO_FALLBACK,
          badges: [`${characterStats?.sceneCount ?? 0}场`, `${characterStats?.lineCount ?? 0}句`],
          placeholderColor: presetHex(character.color),
          ...(character.avatarAssetId !== undefined
            ? { imageUrl: assetStore.url(character.avatarAssetId) }
            : {}),
        }
      }),
    [characters, stats, assetStore],
  )

  const graphNodes = useMemo(
    () => characters.map((character) => ({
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
    // 按现有数量 % 8 轮询色板；取不到（不可能）时回落默认色。
    const preset =
      CHARACTER_COLOR_PRESETS[characters.length % CHARACTER_COLOR_PRESETS.length] ??
      CHARACTER_COLOR_PRESETS.find((entry) => entry.name === DEFAULT_CHARACTER_COLOR)
    const character: Character = {
      id: createId('character') as CharacterId,
      name: '未命名角色',
      color: preset?.name ?? DEFAULT_CHARACTER_COLOR,
      createdAt: Date.now(),
    }
    entityStore.upsertCharacter(character)
  }

  const uploadAvatar = (item: EntityCardItem, file: File) => {
    void (async () => {
      const { assetId } = await assetStore.upload(file, 'character_avatar')
      const character = entityStore.getCharacter(item.id as CharacterId)
      if (!character) return
      entityStore.upsertCharacter({ ...character, avatarAssetId: assetId })
    })()
  }

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="characters-view">
      <div className="flex items-center justify-between border-b border-border px-6 py-3">
        <TabsList>
          <TabsTrigger value="overview">总览</TabsTrigger>
          <TabsTrigger value="relations">关系图谱</TabsTrigger>
        </TabsList>
        <Button size="sm" onClick={createCharacter}>
          <Plus data-icon="inline-start" />
          新建角色
        </Button>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        <EntityCardGrid items={items} onEdit={(item) => setEditingId(item.id)} onUpload={uploadAvatar} />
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
            if (!open) setEditingId(null)
          }}
        />
      )}
    </Tabs>
  )
}
