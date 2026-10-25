import { useEffect, useMemo, useState } from 'react'
import { Atom, Clapperboard, MapPin, Plus, Users } from 'lucide-react'
import { computeWorkspaceEntityStats, createId } from '@dreamloom/script-core'
import type { Location, LocationId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { ImageGenDialog } from '../components/ImageGenDialog.js'
import { RelationGraph } from '../components/RelationGraph.js'
import { useAppRuntime } from '../runtime.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'

const DESCRIPTION_FALLBACK = '暂无场地描述…'

/** 堪景图提示词预填:场地名 + 描述 + 影片美术风格(有则带上)。 */
function locationPrompt(
  location: Location,
  artStyle: string | undefined,
  multiView = false,
): string {
  return [
    multiView
      ? `${location.name}场景多视角堪景图(全景、正面、侧面、俯视),保持同一场景的空间布局、建筑风格、材质、光照与关键道具一致`
      : `${location.name}场景堪景图`,
    location.description !== undefined && location.description !== ''
      ? location.description
      : undefined,
    artStyle !== undefined && artStyle !== '' ? `${artStyle}风格` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}

/**
 * Locations overview: a field-mapped sibling of CharactersView. Locations have
 * no color, so cards use the grid's dashed placeholder variant; stats come
 * from locationStats (场数/人数,纯数字徽章). Prop-less by contract — everything comes from
 * AppRuntimeContext. The 关系图谱 tab renders RelationGraph with neutral
 * (zinc) nodes over orphaned-safe edges; node click reuses the editingId
 * drawer wiring (kind='location').
 */
export function LocationsView() {
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [genTargetId, setGenTargetId] = useState<LocationId | null>(null)
  const imageGenJobs = useImageGenJobs(imageGen ?? null)
  const { stateForRef } = imageGenJobs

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

  // 堪景图回填在服务端完成(job binding),SSE 刷新后新图自然出现;本视图只渲染字段。

  const generateMultiView = async (location: Location) => {
    if (imageGen === undefined || location.imageAssetId === undefined) return
    await imageGenJobs.createJob({
      prompt: locationPrompt(location, session.getProductionSettings().artStyle, true),
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: location.id,
      referenceAssetIds: [location.imageAssetId],
      binding: { entity: 'location', entityId: location.id, field: 'multiViewAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const deleteMultiView = (location: Location) => {
    const current = entityStore.getLocation(location.id)
    if (!current) return
    const next = { ...current }
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
  }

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
          // 纯数字统计:场/人的单位由图标(场记板/人物)表达,不再带单位词。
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
                multiView: {
                  ...(location.multiViewAssetId !== undefined
                    ? { imageUrl: assetStore.url(location.multiViewAssetId) }
                    : {}),
                  onGenerate: () => void generateMultiView(location).catch(() => {}),
                  ...(location.multiViewAssetId !== undefined
                    ? { onDelete: () => deleteMultiView(location) }
                    : {}),
                },
              }
            : {}),
          // 堪景图链(refId = locationId)。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(location.id),
                  onGenerate: () => setGenTargetId(location.id),
                  onRetry: () => {
                    const failedJob = stateForRef(location.id).failedJob
                    if (
                      failedJob?.request.binding?.entity === 'location' &&
                      failedJob.request.binding.field === 'multiViewAssetId'
                    ) {
                      void generateMultiView(location).catch(() => {})
                    } else {
                      setGenTargetId(location.id)
                    }
                  },
                },
              }
            : {}),
        }
      }),
    [locations, stats, assetStore, imageGen, stateForRef],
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

  const uploadImage = async (item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'location_image')
    const location = entityStore.getLocation(item.id as LocationId)
    if (!location) return
    entityStore.upsertLocation({ ...location, imageAssetId: assetId })
  }

  const genLocation = genTargetId !== null ? entityStore.getLocation(genTargetId) : undefined

  const submitGen = async (prompt: string) => {
    if (genTargetId === null) return
    // binding:完成时服务端自动回填 imageAssetId(并回收旧图)。
    await imageGenJobs.createJob({
      prompt,
      targetAssetType: 'location_image',
      refId: genTargetId,
      binding: { entity: 'location', entityId: genTargetId, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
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
      {genTargetId !== null && genLocation !== undefined && (
        <ImageGenDialog
          open
          onOpenChange={(open) => {
            if (!open) setGenTargetId(null)
          }}
          title={`生成${genLocation.name}堪景图`}
          defaultPrompt={locationPrompt(genLocation, session.getProductionSettings().artStyle)}
          onSubmit={submitGen}
        />
      )}
    </Tabs>
  )
}
