import { useEffect, useMemo, useState } from 'react'
import { List, Package, Plus } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { PropId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEmptyState } from '../components/EntityEmptyState.js'
import { EntityListTable } from '../components/EntityListTable.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { propPrompt } from '../components/entityPrompts.js'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '@/i18n/index.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'

/**
 * Props overview + 清单: a field-mapped sibling of LocationsView. Props have
 * no color/stats, so cards use the grid's dashed placeholder variant and the
 * category rides the icon stat badge; the 道具清单 tab renders a semantic
 * table over the same store data. Create/edit go through the shared
 * EntityEditDrawer (kind='prop'); 设定图生成 clicks straight to a job with
 * the assembled prompt (no dialog), binding it back to imageAssetId
 * (server-side fill on completion).
 */
export function PropsView() {
  const { entityStore, assetStore, imageGen } = useAppRuntime()
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const imageGenJobs = useImageGenJobs(imageGen ?? null)
  const { stateForRef } = imageGenJobs

  // Version-counter subscription (same pattern as LocationsView): any
  // entity-store write bumps the version, and the derived props memo
  // recomputes.
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion((value) => value + 1)
    return entityStore.subscribe(bump)
  }, [entityStore])

  const props = useMemo(() => entityStore.getProps(), [entityStore, version])

  // 生成结果的字段回填在服务端完成(job binding),SSE 刷新后新图自然出现;
  // 本视图只渲染字段。

  /** 设定图链:点击直接以道具提示词生图(text-to-image),无弹窗(与角色
   *  形象图/场地堪景图一致)。binding 完成时服务端自动回填 imageAssetId。 */
  const generateProp = async (propId: PropId) => {
    if (imageGen === undefined) return
    const prop = entityStore.getProp(propId)
    if (prop === undefined) return
    await imageGenJobs.createJob({
      prompt: propPrompt(prop),
      targetAssetType: 'prop_image',
      refId: prop.id,
      binding: { entity: 'prop', entityId: prop.id, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  const items = useMemo<EntityCardItem[]>(
    () =>
      props.map((prop) => ({
        id: prop.id,
        name: prop.name,
        meta: prop.category || t('script.mentionCard.uncategorized'),
        subtitle:
          prop.description !== undefined && prop.description !== ''
            ? prop.description
            : t('script.mentionCard.descriptionFallback'),
        // 道具无场次统计:分类是唯一徽章(Package 图标表达道具语义)。
        stats: [{ icon: Package, text: prop.category || t('script.mentionCard.uncategorized') }],
        placeholderVariant: 'dashed',
        ...(prop.imageAssetId !== undefined
          ? { imageUrl: assetStore.url(prop.imageAssetId) }
          : {}),
        // 设定图链(refId = propId):点击直接生成,无弹窗。未配置 imageGen 时
        // 显式隐藏生图按钮(不渲染「即将上线」占位)。
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(prop.id),
                onGenerate: () => void generateProp(prop.id).catch(() => {}),
                onRetry: () => void generateProp(prop.id).catch(() => {}),
              },
            }
          : { hideGen: true }),
      })),
    [props, assetStore, imageGen, stateForRef, t],
  )

  const createProp = () => {
    setCreating(true)
    setEditingId(null)
  }

  const handleDrawerClose = () => {
    setEditingId(null)
    setCreating(false)
  }

  const uploadImage = async (item: EntityCardItem, file: File) => {
    try {
      const { assetId } = await assetStore.upload(file, 'prop_image')
      const current = entityStore.getProp(item.id as PropId)
      if (current) entityStore.upsertProp({ ...current, imageAssetId: assetId })
    } catch {
      toast.error(t('script.mentionCard.propUploadFailed'))
    }
  }

  const emptyState = (
    <EntityEmptyState
      kind="prop"
      title={t('entity.views.empty.prop.title')}
      description={t('entity.views.empty.prop.description')}
      actionLabel={t('entity.drawer.newTitle.prop')}
      onAction={createProp}
    />
  )

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="props-view">
      <div className="relative flex items-center justify-between border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-lg border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <Package data-icon="inline-start" />
            {t('entity.views.tabs.overview')}
          </TabsTrigger>
          <TabsTrigger value="list" className="rounded-md px-5 text-xs has-data-[icon=inline-start]:pl-5">
            <List data-icon="inline-start" />
            {t('entity.views.tabs.propList')}
          </TabsTrigger>
        </TabsList>
        <Button className="ml-auto h-8 px-4" size="sm" onClick={createProp}>
          <Plus data-icon="inline-start" />
          {t('entity.drawer.newTitle.prop')}
        </Button>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        {props.length === 0 ? (
          emptyState
        ) : (
          <EntityCardGrid
            items={items}
            onEdit={(item) => setEditingId(item.id)}
            onUpload={uploadImage}
          />
        )}
      </TabsContent>
      <TabsContent value="list" className="flex-1 overflow-auto p-6">
        {props.length === 0 ? (
          emptyState
        ) : (
          <EntityListTable
            rows={props.map((prop) => ({
              id: prop.id,
              name: prop.name,
              classification: prop.category || t('script.mentionCard.uncategorized'),
              description: prop.description || t('script.mentionCard.descriptionFallback'),
              ...(prop.imageAssetId ? { imageUrl: assetStore.url(prop.imageAssetId) } : {}),
            }))}
            classificationLabel={t('entity.views.classificationLabel.prop')}
            emptyIcon={Package}
            onEdit={setEditingId}
          />
        )}
      </TabsContent>
      {editingId !== null && (
        <EntityEditDrawer
          kind="prop"
          entityId={editingId}
          open
          onOpenChange={(open) => {
            if (!open) handleDrawerClose()
          }}
        />
      )}
      {creating && (
        <EntityEditDrawer
          kind="prop"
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
