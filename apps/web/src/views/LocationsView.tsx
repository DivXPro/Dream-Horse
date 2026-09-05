import { useEffect, useMemo, useState } from 'react'
import { Atom, Clapperboard, MapPin, Plus, Users } from 'lucide-react'
import { computeWorkspaceEntityStats, createId } from '@dreamloom/script-core'
import type { Location, LocationId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { RelationGraph } from '../components/RelationGraph.js'
import { useAppRuntime } from '../runtime.js'

const DESCRIPTION_FALLBACK = '暂无场地描述…'

/**
 * Locations overview: a field-mapped sibling of CharactersView. Locations have
 * no color, so cards use the grid's dashed placeholder variant; stats come
 * from locationStats (N场/N人). Prop-less by contract — everything comes from
 * AppRuntimeContext. The 关系图谱 tab renders RelationGraph with neutral
 * (zinc) nodes over orphaned-safe edges; node click reuses the editingId
 * drawer wiring (kind='location').
 */
export function LocationsView() {
  const { session, entityStore, assetStore } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)

  // Version-counter subscription (same pattern as CharactersView): any
  // entity-store or session write bumps the version, and the derived
  // locations/stats memos recompute.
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

  const locations = useMemo(() => entityStore.getLocations(), [entityStore, version])
  const stats = useMemo(
    () => computeWorkspaceEntityStats(session),
    // version is the invalidation signal for session-derived data.
    [session, version],
  )

  const items = useMemo<EntityCardItem[]>(
    () =>
      locations.map((location) => {
        const locationStats = stats.locations.get(location.id)
        return {
          id: location.id,
          name: location.name,
          subtitle:
            location.description !== undefined && location.description !== ''
              ? location.description
              : DESCRIPTION_FALLBACK,
          stats: [
            { icon: Clapperboard, text: `${locationStats?.sceneCount ?? 0}场` },
            { icon: Users, text: `${locationStats?.characterCount ?? 0}人` },
          ],
          placeholderVariant: 'dashed',
          ...(location.imageAssetId !== undefined
            ? { imageUrl: assetStore.url(location.imageAssetId) }
            : {}),
        }
      }),
    [locations, stats, assetStore],
  )

  const graphNodes = useMemo(
    () => locations.map((location) => ({ id: location.id, name: location.name })),
    [locations],
  )
  const graphEdges = useMemo(() => {
    // 关系可以因实体删除而孤儿化（不级联删除）——这里过滤掉悬空端点。
    const ids = new Set(locations.map((location) => location.id))
    return entityStore
      .getLocationRelations()
      .filter((relation) => ids.has(relation.fromId) && ids.has(relation.toId))
      .map((relation) => ({
        id: relation.id,
        fromId: relation.fromId,
        toId: relation.toId,
        label: relation.label,
      }))
    // version is the invalidation signal for entity-store relations.
  }, [entityStore, locations, version])

  const createLocation = () => {
    const location: Location = {
      id: createId('location') as LocationId,
      name: '未命名场地',
      createdAt: Date.now(),
    }
    entityStore.upsertLocation(location)
  }

  const uploadImage = (item: EntityCardItem, file: File) => {
    void (async () => {
      const { assetId } = await assetStore.upload(file, 'location_image')
      const location = entityStore.getLocation(item.id as LocationId)
      if (!location) return
      entityStore.upsertLocation({ ...location, imageAssetId: assetId })
    })()
  }

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="locations-view">
      <div className="relative flex items-center justify-between border-b border-border px-6 py-3">
        <h1 className="flex items-baseline gap-2 text-base font-semibold">
          场地
          <span className="text-sm font-normal text-muted-foreground">{locations.length}</span>
        </h1>
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-full border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-full px-3 text-xs">
            <MapPin data-icon="inline-start" />
            总览
          </TabsTrigger>
          <TabsTrigger value="relations" className="rounded-full px-3 text-xs">
            <Atom data-icon="inline-start" />
            关系图谱
          </TabsTrigger>
        </TabsList>
        <Button size="sm" onClick={createLocation}>
          <Plus data-icon="inline-start" />
          新建场地
        </Button>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        <EntityCardGrid items={items} onEdit={(item) => setEditingId(item.id)} onUpload={uploadImage} />
      </TabsContent>
      <TabsContent value="relations" className="relative flex-1 overflow-hidden p-6">
        <RelationGraph nodes={graphNodes} edges={graphEdges} onNodeClick={setEditingId} />
        {graphEdges.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <p className="text-sm text-muted-foreground">暂无关系，去编辑场地添加</p>
          </div>
        )}
      </TabsContent>
      {editingId !== null && (
        <EntityEditDrawer
          kind="location"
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
