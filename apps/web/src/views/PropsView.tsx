import { useEffect, useMemo, useState } from 'react'
import { List, Package, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { Prop, PropId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import type { EntityCardItem } from '../components/EntityCardGrid.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { ImageGenDialog } from '../components/ImageGenDialog.js'
import { useAppRuntime } from '../runtime.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'

const DESCRIPTION_FALLBACK = '暂无描述…'
const EMPTY_HINT = '暂无道具，点击新建道具开始整理'

/** 道具设定图提示词预填:名称 + 分类 + 描述(有则带上)。 */
function propPrompt(prop: Prop): string {
  return [
    `${prop.name}道具设定图,单个道具完整展示,纯色背景`,
    prop.category ? `分类:${prop.category}` : undefined,
    prop.description || undefined,
  ]
    .filter((part) => part !== undefined)
    .join(',')
}

/**
 * Props overview + 清单: a field-mapped sibling of LocationsView. Props have
 * no color/stats, so cards use the grid's dashed placeholder variant and the
 * category rides the icon stat badge; the 道具清单 tab renders a semantic
 * table over the same store data. Create/edit go through the shared
 * EntityEditDrawer (kind='prop'); 设定图生成 opens ImageGenDialog and binds
 * the job back to imageAssetId (server-side fill on completion).
 */
export function PropsView() {
  const { entityStore, assetStore, imageGen } = useAppRuntime()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [genTargetId, setGenTargetId] = useState<PropId | null>(null)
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

  const items = useMemo<EntityCardItem[]>(
    () =>
      props.map((prop) => ({
        id: prop.id,
        name: prop.name,
        meta: prop.category || '未分类',
        subtitle:
          prop.description !== undefined && prop.description !== ''
            ? prop.description
            : DESCRIPTION_FALLBACK,
        // 道具无场次统计:分类是唯一徽章(Package 图标表达道具语义)。
        stats: [{ icon: Package, text: prop.category || '未分类' }],
        placeholderVariant: 'dashed',
        ...(prop.imageAssetId !== undefined
          ? { imageUrl: assetStore.url(prop.imageAssetId) }
          : {}),
        // 设定图链(refId = propId):点击打开提示词弹窗。未配置 imageGen 时
        // 显式隐藏生图按钮(不渲染「即将上线」占位)。
        ...(imageGen !== undefined
          ? {
              gen: {
                state: stateForRef(prop.id),
                onGenerate: () => setGenTargetId(prop.id),
                onRetry: () => setGenTargetId(prop.id),
              },
            }
          : { hideGen: true }),
      })),
    [props, assetStore, imageGen, stateForRef],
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
      toast.error('道具图片上传失败，请重试')
    }
  }

  const genProp = genTargetId !== null ? entityStore.getProp(genTargetId) : undefined

  const submitGen = async (prompt: string) => {
    if (genTargetId === null) return
    // binding:完成时服务端自动回填 imageAssetId(并回收旧图)。
    await imageGenJobs.createJob({
      prompt,
      targetAssetType: 'prop_image',
      refId: genTargetId,
      binding: { entity: 'prop', entityId: genTargetId, field: 'imageAssetId' },
      size: { width: 1024, height: 1024 },
    })
  }

  return (
    <Tabs defaultValue="overview" className="flex h-full flex-col" data-testid="props-view">
      <div className="relative flex items-center justify-between border-b border-border px-6 py-3">
        <h1 className="flex items-baseline gap-2 text-base font-semibold">
          道具
          <span className="text-sm font-normal text-muted-foreground">{props.length}</span>
        </h1>
        <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-full border border-border/60 p-0.5">
          <TabsTrigger value="overview" className="rounded-full px-3 text-xs">
            <Package data-icon="inline-start" />
            总览
          </TabsTrigger>
          <TabsTrigger value="list" className="rounded-full px-3 text-xs">
            <List data-icon="inline-start" />
            道具清单
          </TabsTrigger>
        </TabsList>
        <Button size="sm" onClick={createProp}>
          <Plus data-icon="inline-start" />
          新建道具
        </Button>
      </div>
      <TabsContent value="overview" className="flex-1 overflow-auto p-6">
        {props.length === 0 ? (
          <p className="text-sm text-muted-foreground">{EMPTY_HINT}</p>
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
          <p className="text-sm text-muted-foreground">{EMPTY_HINT}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-2 pr-4 font-medium">图片</th>
                <th className="py-2 pr-4 font-medium">名称</th>
                <th className="py-2 pr-4 font-medium">分类</th>
                <th className="py-2 pr-4 font-medium">描述</th>
                <th className="py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.map((prop) => (
                <tr key={prop.id} className="border-b border-border/60">
                  <td className="py-2 pr-4">
                    {prop.imageAssetId !== undefined ? (
                      <img
                        src={assetStore.url(prop.imageAssetId)}
                        alt={prop.name}
                        className="size-10 rounded-md object-cover"
                      />
                    ) : (
                      <div className="flex size-10 items-center justify-center rounded-md border-2 border-dashed border-border bg-muted/40">
                        <Package className="size-4 text-muted-foreground" strokeWidth={1.5} />
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-4 font-medium">{prop.name}</td>
                  <td className="py-2 pr-4 text-muted-foreground">{prop.category || '未分类'}</td>
                  <td className="max-w-64 truncate py-2 pr-4 text-muted-foreground">
                    {prop.description !== undefined && prop.description !== ''
                      ? prop.description
                      : DESCRIPTION_FALLBACK}
                  </td>
                  <td className="py-2">
                    <Button variant="outline" size="xs" onClick={() => setEditingId(prop.id)}>
                      编辑{prop.name}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
      {genTargetId !== null && genProp !== undefined && (
        <ImageGenDialog
          open
          onOpenChange={(open) => {
            if (!open) setGenTargetId(null)
          }}
          title={`生成${genProp.name}道具设定图`}
          defaultPrompt={propPrompt(genProp)}
          onSubmit={submitGen}
        />
      )}
    </Tabs>
  )
}
