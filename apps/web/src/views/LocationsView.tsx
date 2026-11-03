import { useEffect, useMemo, useState } from 'react'
import { Clapperboard, List, MapPin, Plus, Users } from 'lucide-react'
import { computeDramaEntityStats } from '@dreamloom/script-core'
import type { Location, LocationId } from '@dreamloom/script-core'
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
import { EntityListTable } from '../components/EntityListTable.js'
import { ImageGenDialog } from '../components/ImageGenDialog.js'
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
 * Locations overview + 清单: a field-mapped sibling of CharactersView. Locations have
 * no color, so cards use the grid's dashed placeholder variant; stats come
 * from locationStats (场数/人数,纯数字徽章). Prop-less by contract — everything comes from
 * AppRuntimeContext. The 场地清单 tab renders a semantic table over the same
 * store data (groupName → 分组, empty → 未分组); edit actions reuse the
 * editingId drawer wiring (kind='location').
 */
export function LocationsView() {
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)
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

  // 总览与清单共用这份过滤结果；徽章仍用全剧 stats。
  const visibleLocations = useMemo(() => {
    if (episodeFilter === ALL_EPISODES) return locations
    return locations.filter(
      (location) =>
        stats.locations
          .get(location.id)
          ?.scenes.some((scene) => scene.episodeId === episodeFilter) ?? false,
    )
  }, [locations, stats, episodeFilter])

  const filteredEpisodeTitle =
    episodeFilter === ALL_EPISODES
      ? undefined
      : (episodes.find((episode) => episode.id === episodeFilter)?.title ?? '该集')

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

  const uploadMultiView = async (location: Location, file: File) => {
    const { assetId } = await assetStore.upload(file, 'location_image')
    const current = entityStore.getLocation(location.id)
    if (!current) return
    entityStore.upsertLocation({ ...current, multiViewAssetId: assetId })
  }

  const items = useMemo<EntityCardItem[]>(
    () =>
      visibleLocations.map((location) => {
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
                  onUpload: (file) => uploadMultiView(location, file),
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
    [visibleLocations, stats, assetStore, imageGen, stateForRef],
  )

  const createLocation = () => {
    setCreating(true)
    setEditingId(null)
  }

  const handleDrawerClose = () => {
    setEditingId(null)
    setCreating(false)
  }

  const uploadImage = async (item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'location_image')
    const location = entityStore.getLocation(item.id as LocationId)
    if (!location) return
    entityStore.upsertLocation({ ...location, imageAssetId: assetId })
  }

  const deleteImage = (item: EntityCardItem) => {
    const location = entityStore.getLocation(item.id as LocationId)
    if (!location) return
    const next = { ...location }
    delete next.imageAssetId
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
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

  const emptyState =
    filteredEpisodeTitle !== undefined ? (
      <EntityEmptyState
        kind="location"
        title={`《${filteredEpisodeTitle}》暂无场地`}
        description="当前筛选下没有场地，可切换其他剧集继续查看。"
      />
    ) : (
      <EntityEmptyState
        kind="location"
        title="为故事找到发生的地方"
        description="创建场地，整理场景描述与堪景图，让每个世界都有清晰的模样。"
        actionLabel="新建场地"
        onAction={createLocation}
      />
    )

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="locations-view">
      <div className="relative flex items-center justify-between border-b border-border px-6 py-3">
        <TabsList className="absolute left-1/2 h-11 -translate-x-1/2 rounded-lg border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <MapPin data-icon="inline-start" />
            总览
          </TabsTrigger>
          <TabsTrigger value="list" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <List data-icon="inline-start" />
            场地清单
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-2">
          <EpisodeFilter
            episodes={episodes}
            value={episodeFilter}
            onValueChange={setEpisodeFilter}
          />
          <Button size="sm" onClick={createLocation}>
            <Plus data-icon="inline-start" />
            新建场地
          </Button>
        </div>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        {visibleLocations.length === 0 ? (
          emptyState
        ) : (
          <EntityCardGrid
            items={items}
            onEdit={(item) => setEditingId(item.id)}
            onUpload={uploadImage}
            onDeleteImage={deleteImage}
          />
        )}
      </TabsContent>
      <TabsContent value="list" className="flex-1 overflow-auto p-6">
        {visibleLocations.length === 0 ? (
          emptyState
        ) : (
          <EntityListTable
            rows={visibleLocations.map((location) => ({
              id: location.id,
              name: location.name,
              classification: location.groupName || '未分组',
              description: location.description || DESCRIPTION_FALLBACK,
              ...(location.imageAssetId ? { imageUrl: assetStore.url(location.imageAssetId) } : {}),
            }))}
            classificationLabel="分组"
            emptyIcon={MapPin}
            onEdit={setEditingId}
          />
        )}
      </TabsContent>
      {editingId !== null && (
        <EntityEditDrawer
          kind="location"
          entityId={editingId}
          open
          onOpenChange={(open) => {
            if (!open) handleDrawerClose()
          }}
        />
      )}
      {creating && (
        <EntityEditDrawer
          kind="location"
          isNew
          open
          onOpenChange={(open) => {
            if (!open) handleDrawerClose()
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
