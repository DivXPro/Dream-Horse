import { useEffect, useMemo, useState } from 'react'
import { FilmSlate as Clapperboard, List, Park, Plus, Users } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { computeDramaEntityStats } from '@dreamloom/script-core'
import type { Set, SetId } from '@dreamloom/script-core'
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
import { setPrompt, setTopViewPrompt } from '../components/entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'

/**
 * Sets overview + 清单: a field-mapped sibling of CharactersView. Sets have
 * no color, so cards use the grid's dashed placeholder variant; stats come
 * from setStats (场数/人数,纯数字徽章). Prop-less by contract — everything comes from
 * AppRuntimeContext. The 布景清单 tab renders a semantic table over the same
 * store data (groupName → 分组, empty → 未分组); edit actions reuse the
 * editingId drawer wiring (kind='set').
 */
export function SetsView() {
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)
  const imageGenJobs = useImageGenJobs(imageGen ?? null)
  const { stateForRef } = imageGenJobs

  // Version-counter subscription (same pattern as CharactersView): any
  // entity-store or session write bumps the version, and the derived
  // sets/stats memos recompute.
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

  const sets = useMemo(() => entityStore.getSets(), [entityStore, version])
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
  const visibleSets = useMemo(() => {
    if (episodeFilter === ALL_EPISODES) return sets
    return sets.filter(
      (set) =>
        stats.sets
          .get(set.id)
          ?.scenes.some((scene) => scene.episodeId === episodeFilter) ?? false,
    )
  }, [sets, stats, episodeFilter])

  const filteredEpisodeTitle =
    episodeFilter === ALL_EPISODES
      ? undefined
      : (episodes.find((episode) => episode.id === episodeFilter)?.title ?? t('entity.views.episodeFallback'))

  // 堪景图回填在服务端完成(job binding),SSE 刷新后新图自然出现;本视图只渲染字段。

  /** 堪景图链:点击直接以布景提示词生图(text-to-image),无弹窗。
   *  binding 声明完成时服务端自动回填 imageAssetId(并回收旧图)。 */
  const generateSet = async (set: Set) => {
    if (imageGen === undefined) return
    await imageGenJobs.createJob({
      prompt: setPrompt(set, session.getProductionSettings().artStyle),
      targetAssetType: 'set_image',
      refId: set.id,
      binding: { entity: 'set', entityId: set.id, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const generateTopView = async (set: Set): Promise<string> => {
    if (imageGen === undefined || set.imageAssetId === undefined) {
      throw new Error(t('script.mentionCard.needScoutFirst'))
    }
    const job = await imageGenJobs.createJob({
      prompt: setTopViewPrompt(set, session.getProductionSettings().artStyle),
      mode: 'image_to_image',
      targetAssetType: 'set_image',
      refId: set.id,
      referenceAssetIds: [set.imageAssetId],
      binding: { entity: 'set', entityId: set.id, field: 'topViewAssetId' },
      size: { width: 1024, height: 1024 },
    })
    const completed = await waitForImageJob(imageGen, job)
    const assetId = completed.assetIds?.[0]
    if (assetId === undefined) throw new Error(t('script.mentionCard.topViewNoAsset'))
    return assetId
  }

  const generateMultiView = async (set: Set) => {
    if (imageGen === undefined || set.imageAssetId === undefined) return
    const topViewAssetId = set.topViewAssetId ?? (await generateTopView(set))
    await imageGenJobs.createJob({
      prompt: setPrompt(set, session.getProductionSettings().artStyle, true),
      mode: 'image_to_image',
      targetAssetType: 'set_image',
      refId: set.id,
      referenceAssetIds: [set.imageAssetId, topViewAssetId],
      binding: { entity: 'set', entityId: set.id, field: 'multiViewAssetId' },
      brief: {
        references: [
          t('script.mentionCard.scoutRef', { name: set.name }),
          t('script.mentionCard.topViewLayoutRef', { name: set.name }),
        ],
      },
      size: { width: 1024, height: 1024 },
    })
  }

  const submitTopView = (set: Set) => {
    void generateTopView(set).catch((error: unknown) => {
      // UiError(如 waitForImageJob 失败兜底)经 errorText 解析为当前 UI 语言;
      // 普通 Error(服务端 message)逐字透传。
      toast.error(t('script.mentionCard.topViewSubmitFailed'), {
        description: error instanceof Error ? errorText(error, t) : t('script.mentionCard.retryLater'),
      })
    })
  }

  const submitMultiView = (set: Set) => {
    void generateMultiView(set).catch((error: unknown) => {
      toast.error(t('script.mentionCard.multiViewSubmitFailed'), {
        description: error instanceof Error ? errorText(error, t) : t('script.mentionCard.retryLater'),
      })
    })
  }

  const deleteTopView = (set: Set) => {
    const current = entityStore.getSet(set.id)
    if (!current) return
    const next = { ...current }
    delete next.topViewAssetId
    entityStore.upsertSet(next)
  }

  const uploadTopView = async (set: Set, file: File) => {
    const { assetId } = await assetStore.upload(file, 'set_image')
    const current = entityStore.getSet(set.id)
    if (!current) return
    const next = { ...current, topViewAssetId: assetId }
    delete next.multiViewAssetId
    entityStore.upsertSet(next)
  }

  const deleteMultiView = (set: Set) => {
    const current = entityStore.getSet(set.id)
    if (!current) return
    const next = { ...current }
    delete next.multiViewAssetId
    entityStore.upsertSet(next)
  }

  const uploadMultiView = async (set: Set, file: File) => {
    const { assetId } = await assetStore.upload(file, 'set_image')
    const current = entityStore.getSet(set.id)
    if (!current) return
    entityStore.upsertSet({ ...current, multiViewAssetId: assetId })
  }

  const items = useMemo<EntityCardItem[]>(
    () =>
      visibleSets.map((set) => {
        const setStats = stats.sets.get(set.id)
        return {
          id: set.id,
          name: set.name,
          subtitle:
            set.description !== undefined && set.description !== ''
              ? set.description
              : t('script.mentionCard.setDescriptionFallback'),
          // 纯数字统计:场/人的单位由图标(场记板/角色)表达,不再带单位词。
          stats: [
            { icon: Clapperboard, text: `${setStats?.sceneCount ?? 0}` },
            { icon: Users, text: `${setStats?.characterCount ?? 0}` },
          ],
          placeholderVariant: 'dashed',
          ...(set.imageAssetId !== undefined
            ? { imageUrl: assetStore.url(set.imageAssetId) }
            : {}),
          ...(imageGen !== undefined && set.imageAssetId !== undefined
            ? {
                topView: {
                  ...(set.topViewAssetId !== undefined
                    ? { imageUrl: assetStore.url(set.topViewAssetId) }
                    : {}),
                  onGenerate: () => submitTopView(set),
                  onUpload: (file) => uploadTopView(set, file),
                  ...(set.topViewAssetId !== undefined
                    ? { onDelete: () => deleteTopView(set) }
                    : {}),
                },
                multiView: {
                  ...(set.multiViewAssetId !== undefined
                    ? { imageUrl: assetStore.url(set.multiViewAssetId) }
                    : {}),
                  onGenerate: () => submitMultiView(set),
                  onUpload: (file) => uploadMultiView(set, file),
                  ...(set.multiViewAssetId !== undefined
                    ? { onDelete: () => deleteMultiView(set) }
                    : {}),
                },
              }
            : {}),
          // 堪景图链(refId = setId):点击直接生成,无弹窗(与角色形象图一致)。
          ...(imageGen !== undefined
            ? {
                gen: {
                  state: stateForRef(set.id),
                  onGenerate: () => void generateSet(set).catch(() => {}),
                  onRetry: () => {
                    const failedJob = stateForRef(set.id).failedJob
                    if (
                      failedJob?.request.binding?.entity === 'set' &&
                      failedJob.request.binding.field === 'multiViewAssetId'
                    ) {
                      submitMultiView(set)
                    } else if (
                      failedJob?.request.binding?.entity === 'set' &&
                      failedJob.request.binding.field === 'topViewAssetId'
                    ) {
                      submitTopView(set)
                    } else {
                      void generateSet(set).catch(() => {})
                    }
                  },
                },
              }
            : {}),
        }
      }),
    [visibleSets, stats, assetStore, imageGen, stateForRef, t],
  )

  const createSet = () => {
    setCreating(true)
    setEditingId(null)
  }

  const handleDrawerClose = () => {
    setEditingId(null)
    setCreating(false)
  }

  const uploadImage = async (item: EntityCardItem, file: File) => {
    const { assetId } = await assetStore.upload(file, 'set_image')
    const set = entityStore.getSet(item.id as SetId)
    if (!set) return
    const next = { ...set, imageAssetId: assetId }
    delete next.topViewAssetId
    delete next.multiViewAssetId
    entityStore.upsertSet(next)
  }

  const deleteImage = (item: EntityCardItem) => {
    const set = entityStore.getSet(item.id as SetId)
    if (!set) return
    const next = { ...set }
    delete next.imageAssetId
    delete next.topViewAssetId
    delete next.multiViewAssetId
    entityStore.upsertSet(next)
  }

  const emptyState =
    filteredEpisodeTitle !== undefined ? (
      <EntityEmptyState
        kind="set"
        title={t('entity.views.filteredEmpty.setTitle', { title: filteredEpisodeTitle })}
        description={t('entity.views.filteredEmpty.setDescription')}
      />
    ) : (
      <EntityEmptyState
        kind="set"
        title={t('entity.views.empty.set.title')}
        description={t('entity.views.empty.set.description')}
        actionLabel={t('entity.drawer.newTitle.set')}
        onAction={createSet}
      />
    )

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="sets-view">
      <div className="relative flex items-center justify-between border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-lg border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <Park data-icon="inline-start" />
            {t('entity.views.tabs.overview')}
          </TabsTrigger>
          <TabsTrigger value="list" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <List data-icon="inline-start" />
            {t('entity.views.tabs.setList')}
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-2">
          <EpisodeFilter
            episodes={episodes}
            value={episodeFilter}
            onValueChange={setEpisodeFilter}
          />
          <Button size="sm" className="h-8 px-4" onClick={createSet}>
            <Plus data-icon="inline-start" />
            {t('entity.drawer.newTitle.set')}
          </Button>
        </div>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        {visibleSets.length === 0 ? (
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
        {visibleSets.length === 0 ? (
          emptyState
        ) : (
          <EntityListTable
            rows={visibleSets.map((set) => ({
              id: set.id,
              name: set.name,
              classification: set.groupName || t('entity.views.ungrouped'),
              description:
                set.description || t('script.mentionCard.setDescriptionFallback'),
              ...(set.imageAssetId ? { imageUrl: assetStore.url(set.imageAssetId) } : {}),
            }))}
            classificationLabel={t('entity.views.classificationLabel.set')}
            emptyIcon={Park}
            onEdit={setEditingId}
          />
        )}
      </TabsContent>
      {editingId !== null && (
        <EntityEditDrawer
          kind="set"
          entityId={editingId}
          open
          onOpenChange={(open) => {
            if (!open) handleDrawerClose()
          }}
        />
      )}
      {creating && (
        <EntityEditDrawer
          kind="set"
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
