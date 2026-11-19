import { useEffect, useMemo, useState } from 'react'
import { FilmSlate as Clapperboard, List, MapPin, Plus, Users } from '@phosphor-icons/react'
import { toast } from 'sonner'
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
import { locationPrompt, locationTopViewPrompt } from '../components/entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'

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
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)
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
        title: session.getEpisodeTitle(id) ?? t('entity.views.unnamedEpisode'),
      })),
    // version is the invalidation signal for episode metadata; t for UI language.
    [session, version, t],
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
      : (episodes.find((episode) => episode.id === episodeFilter)?.title ?? t('entity.views.episodeFallback'))

  // 堪景图回填在服务端完成(job binding),SSE 刷新后新图自然出现;本视图只渲染字段。

  /** 堪景图链:点击直接以场地提示词生图(text-to-image),无弹窗。
   *  binding 声明完成时服务端自动回填 imageAssetId(并回收旧图)。 */
  const generateLocation = async (location: Location) => {
    if (imageGen === undefined) return
    await imageGenJobs.createJob({
      prompt: locationPrompt(location, session.getProductionSettings().artStyle),
      targetAssetType: 'location_image',
      refId: location.id,
      binding: { entity: 'location', entityId: location.id, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const generateTopView = async (location: Location): Promise<string> => {
    if (imageGen === undefined || location.imageAssetId === undefined) {
      throw new Error(t('script.mentionCard.needScoutFirst'))
    }
    const job = await imageGenJobs.createJob({
      prompt: locationTopViewPrompt(location, session.getProductionSettings().artStyle),
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: location.id,
      referenceAssetIds: [location.imageAssetId],
      binding: { entity: 'location', entityId: location.id, field: 'topViewAssetId' },
      size: { width: 1024, height: 1024 },
    })
    const completed = await waitForImageJob(imageGen, job)
    const assetId = completed.assetIds?.[0]
    if (assetId === undefined) throw new Error(t('script.mentionCard.topViewNoAsset'))
    return assetId
  }

  const generateMultiView = async (location: Location) => {
    if (imageGen === undefined || location.imageAssetId === undefined) return
    const topViewAssetId = location.topViewAssetId ?? (await generateTopView(location))
    await imageGenJobs.createJob({
      prompt: locationPrompt(location, session.getProductionSettings().artStyle, true),
      mode: 'image_to_image',
      targetAssetType: 'location_image',
      refId: location.id,
      referenceAssetIds: [location.imageAssetId, topViewAssetId],
      binding: { entity: 'location', entityId: location.id, field: 'multiViewAssetId' },
      brief: {
        references: [
          t('script.mentionCard.scoutRef', { name: location.name }),
          t('script.mentionCard.topViewLayoutRef', { name: location.name }),
        ],
      },
      size: { width: 1024, height: 1024 },
    })
  }

  const submitTopView = (location: Location) => {
    void generateTopView(location).catch((error: unknown) => {
      // UiError(如 waitForImageJob 失败兜底)经 errorText 解析为当前 UI 语言;
      // 普通 Error(服务端 message)逐字透传。
      toast.error(t('script.mentionCard.topViewSubmitFailed'), {
        description: error instanceof Error ? errorText(error, t) : t('script.mentionCard.retryLater'),
      })
    })
  }

  const submitMultiView = (location: Location) => {
    void generateMultiView(location).catch((error: unknown) => {
      toast.error(t('script.mentionCard.multiViewSubmitFailed'), {
        description: error instanceof Error ? errorText(error, t) : t('script.mentionCard.retryLater'),
      })
    })
  }

  const deleteTopView = (location: Location) => {
    const current = entityStore.getLocation(location.id)
    if (!current) return
    const next = { ...current }
    delete next.topViewAssetId
    entityStore.upsertLocation(next)
  }

  const uploadTopView = async (location: Location, file: File) => {
    const { assetId } = await assetStore.upload(file, 'location_image')
    const current = entityStore.getLocation(location.id)
    if (!current) return
    const next = { ...current, topViewAssetId: assetId }
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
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
              : t('script.mentionCard.locationDescriptionFallback'),
          // 纯数字统计:场/人的单位由图标(场记板/角色)表达,不再带单位词。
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
                topView: {
                  ...(location.topViewAssetId !== undefined
                    ? { imageUrl: assetStore.url(location.topViewAssetId) }
                    : {}),
                  onGenerate: () => submitTopView(location),
                  onUpload: (file) => uploadTopView(location, file),
                  ...(location.topViewAssetId !== undefined
                    ? { onDelete: () => deleteTopView(location) }
                    : {}),
                },
                multiView: {
                  ...(location.multiViewAssetId !== undefined
                    ? { imageUrl: assetStore.url(location.multiViewAssetId) }
                    : {}),
                  onGenerate: () => submitMultiView(location),
                  onUpload: (file) => uploadMultiView(location, file),
                  ...(location.multiViewAssetId !== undefined
                    ? { onDelete: () => deleteMultiView(location) }
                    : {}),
                },
              }
            : {}),
          // 堪景图链(refId = locationId):点击直接生成,无弹窗(与角色形象图一致)。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(location.id),
                  onGenerate: () => void generateLocation(location).catch(() => {}),
                  onRetry: () => {
                    const failedJob = stateForRef(location.id).failedJob
                    if (
                      failedJob?.request.binding?.entity === 'location' &&
                      failedJob.request.binding.field === 'multiViewAssetId'
                    ) {
                      submitMultiView(location)
                    } else if (
                      failedJob?.request.binding?.entity === 'location' &&
                      failedJob.request.binding.field === 'topViewAssetId'
                    ) {
                      submitTopView(location)
                    } else {
                      void generateLocation(location).catch(() => {})
                    }
                  },
                },
              }
            : {}),
        }
      }),
    [visibleLocations, stats, assetStore, imageGen, stateForRef, t],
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
    const next = { ...location, imageAssetId: assetId }
    delete next.topViewAssetId
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
  }

  const deleteImage = (item: EntityCardItem) => {
    const location = entityStore.getLocation(item.id as LocationId)
    if (!location) return
    const next = { ...location }
    delete next.imageAssetId
    delete next.topViewAssetId
    delete next.multiViewAssetId
    entityStore.upsertLocation(next)
  }

  const emptyState =
    filteredEpisodeTitle !== undefined ? (
      <EntityEmptyState
        kind="location"
        title={t('entity.views.filteredEmpty.locationTitle', { title: filteredEpisodeTitle })}
        description={t('entity.views.filteredEmpty.locationDescription')}
      />
    ) : (
      <EntityEmptyState
        kind="location"
        title={t('entity.views.empty.location.title')}
        description={t('entity.views.empty.location.description')}
        actionLabel={t('entity.drawer.newTitle.location')}
        onAction={createLocation}
      />
    )

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="locations-view">
      <div className="relative flex items-center justify-between border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-lg border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <MapPin data-icon="inline-start" />
            {t('entity.views.tabs.overview')}
          </TabsTrigger>
          <TabsTrigger value="list" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <List data-icon="inline-start" />
            {t('entity.views.tabs.locationList')}
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-2">
          <EpisodeFilter
            episodes={episodes}
            value={episodeFilter}
            onValueChange={setEpisodeFilter}
          />
          <Button size="sm" className="h-8 px-4" onClick={createLocation}>
            <Plus data-icon="inline-start" />
            {t('entity.drawer.newTitle.location')}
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
              classification: location.groupName || t('entity.views.ungrouped'),
              description:
                location.description || t('script.mentionCard.locationDescriptionFallback'),
              ...(location.imageAssetId ? { imageUrl: assetStore.url(location.imageAssetId) } : {}),
            }))}
            classificationLabel={t('entity.views.classificationLabel.location')}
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
    </Tabs>
  )
}
