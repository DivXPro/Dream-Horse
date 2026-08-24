import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { computeEntityStats, createId } from '@dreamloom/script-core'
import type { Location, LocationId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { useAppRuntime } from '../runtime.js'

const EPISODE_ID = 'episode_001'
const DESCRIPTION_FALLBACK = '暂无场地描述…'

/**
 * Locations overview: a field-mapped sibling of CharactersView. Locations have
 * no color, so cards use the grid's dashed placeholder variant; badges come
 * from locationStats (N场/N人). Prop-less by contract — everything comes from
 * AppRuntimeContext. The 关系图谱 tab is a placeholder filled by Task 16; the
 * edit drawer is Task 14's shared EntityEditDrawer with kind='location'.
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
    () => computeEntityStats(session, EPISODE_ID),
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
          badges: [
            `${locationStats?.sceneCount ?? 0}场`,
            `${locationStats?.characterCount ?? 0}人`,
          ],
          placeholderVariant: 'dashed',
          ...(location.imageAssetId !== undefined
            ? { imageUrl: assetStore.url(location.imageAssetId) }
            : {}),
        }
      }),
    [locations, stats, assetStore],
  )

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
      <div className="flex items-center justify-between border-b border-border px-6 py-3">
        <TabsList>
          <TabsTrigger value="overview">总览</TabsTrigger>
          <TabsTrigger value="relations">关系图谱</TabsTrigger>
        </TabsList>
        <Button size="sm" onClick={createLocation}>
          <Plus data-icon="inline-start" />
          新建场地
        </Button>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        <EntityCardGrid items={items} onEdit={(item) => setEditingId(item.id)} onUpload={uploadImage} />
      </TabsContent>
      <TabsContent value="relations" className="flex-1 overflow-auto p-6">
        {/* Task 16 填充关系图谱 */}
        <div data-testid="relation-graph-slot" />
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
