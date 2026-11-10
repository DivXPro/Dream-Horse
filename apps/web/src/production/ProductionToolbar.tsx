import { useState } from 'react'
import { MapPin, Package, User, Image as ImageIcon } from 'lucide-react'
import { createId } from '@dreamloom/script-core'
import type { ProductionImageNodeId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { InputClear } from '@/components/ui/input-clear'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useProductionFlow } from './flow-context.js'
import { rollReferenceMode } from './reference-config.js'

type EntityKind = 'character' | 'prop' | 'location'

/**
 * 画布底部工具条:向当前卷添加素材节点(人物/道具/场地) + 智能补全开关。
 * 添加的卡片是该卷的显性参考;智能补全开启时 Agent 只补充画布上没有的实体。
 */
export function ProductionToolbar() {
  const { entityStore, assetStore, session, currentRoll, references, addNode } = useProductionFlow()
  const { roll } = currentRoll
  const mode = rollReferenceMode(roll)

  const visibleNodeIds = new Set([
    ...references.characters.map((entity) => `character:${entity.id}`),
    ...references.props.map((entity) => `prop:${entity.id}`),
    ...references.locations.map((entity) => `location:${entity.id}`),
  ])

  const groups: {
    kind: EntityKind
    label: string
    icon: typeof User
    entities: readonly { id: string; name: string; imageUrl?: string | undefined }[]
  }[] = [
    // 人物用头像(avatarAssetId),道具/场地用参考图(imageAssetId);
    // 无图实体回退为类型图标。
    {
      kind: 'character',
      label: '人物',
      icon: User,
      entities: entityStore.getCharacters().map((entity) => ({
        id: entity.id,
        name: entity.name,
        imageUrl: entity.avatarAssetId ? assetStore.url(entity.avatarAssetId) : undefined,
      })),
    },
    {
      kind: 'prop',
      label: '道具',
      icon: Package,
      entities: entityStore.getProps().map((entity) => ({
        id: entity.id,
        name: entity.name,
        imageUrl: entity.imageAssetId ? assetStore.url(entity.imageAssetId) : undefined,
      })),
    },
    {
      kind: 'location',
      label: '场地',
      icon: MapPin,
      entities: entityStore.getLocations().map((entity) => ({
        id: entity.id,
        name: entity.name,
        imageUrl: entity.imageAssetId ? assetStore.url(entity.imageAssetId) : undefined,
      })),
    },
  ]

  return (
    <div
      role="toolbar"
      aria-label="制片工具"
      data-testid="production-toolbar"
      className="nodrag absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onMouseDown={(event) => event.stopPropagation()}
    >
      {groups.map((group) => (
        <EntityPicker
          key={group.kind}
          group={group}
          isVisible={(nodeId) => visibleNodeIds.has(nodeId)}
          onAdd={addNode}
        />
      ))}
      <Button
        variant="ghost"
        size="xs"
        aria-label="添加图片"
        data-testid="production-add-image"
        onClick={() => {
          const latest = session.getProductionRoll(roll.id)
          if (!latest) return
          const now = Date.now()
          session.upsertProductionRoll({
            ...latest,
            imageNodes: [
              ...(latest.imageNodes ?? []),
              {
                id: createId('pimage') as ProductionImageNodeId,
                name: `图片 ${(latest.imageNodes?.length ?? 0) + 1}`,
                prompt: '',
                createdAt: now,
                updatedAt: now,
              },
            ],
          })
        }}
      >
        <ImageIcon data-icon="inline-start" />
        图片
      </Button>
      <span
        role="separator"
        aria-orientation="vertical"
        className="mx-1 h-4 w-px shrink-0 bg-border"
      />
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="flex items-center gap-1.5 px-1.5">
              <span className="text-[11px] text-muted-foreground">智能补全</span>
              <Switch
                size="sm"
                aria-label="智能补全"
                checked={mode === 'agent'}
                onCheckedChange={(checked) => {
                  const latest = session.getProductionRoll(roll.id)
                  if (latest) {
                    session.upsertProductionRoll({
                      ...latest,
                      referenceMode: checked ? 'agent' : 'manual',
                    })
                  }
                }}
              />
            </span>
          }
        />
        <TooltipContent side="top">
          {mode === 'agent'
            ? '画布卡片始终作为参考;Agent 会自动补充未添加的实体'
            : '仅使用画布卡片与手动添加的资源作为参考'}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

function EntityPicker({
  group,
  isVisible,
  onAdd,
}: {
  group: { kind: EntityKind; label: string; icon: typeof User; entities: readonly { id: string; name: string; imageUrl?: string | undefined }[] }
  isVisible(nodeId: string): boolean
  onAdd(nodeId: string): void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const Icon = group.icon
  const keyword = query.trim().toLowerCase()
  const filtered = group.entities.filter((entity) => entity.name.toLowerCase().includes(keyword))

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            data-testid={`production-add-${group.kind}`}
            aria-label={`添加${group.label}卡片`}
          />
        }
      >
        <Icon data-icon="inline-start" />
        {group.label}
      </PopoverTrigger>
      <PopoverContent side="top" align="center" sideOffset={12} className="w-56 p-2">
        <InputClear
          value={query}
          onChange={setQuery}
          aria-label={`搜索${group.label}`}
          placeholder={`搜索${group.label}…`}
          className="h-7 text-xs"
        />
        <div className="mt-1.5 flex max-h-56 flex-col gap-0.5 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              {group.entities.length === 0 ? `字典里还没有${group.label}` : '没有匹配的实体'}
            </p>
          ) : (
            filtered.map((entity) => {
              const nodeId = `${group.kind}:${entity.id}`
              const visible = isVisible(nodeId)
              return (
                <button
                  key={entity.id}
                  type="button"
                  disabled={visible}
                  data-testid={`production-add-option-${nodeId}`}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => {
                    onAdd(nodeId)
                    setOpen(false)
                    setQuery('')
                  }}
                >
                  {entity.imageUrl ? (
                    <img src={entity.imageUrl} alt="" className="size-4 shrink-0 rounded object-cover" />
                  ) : (
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{entity.name}</span>
                  {visible && <span className="shrink-0 text-[10px] text-muted-foreground">已添加</span>}
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
