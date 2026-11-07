import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { ProductionReferenceAsset } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useProductionFlow } from './flow-context.js'
import { rollReferenceMode } from './reference-config.js'

/** 当前胶片的参考资源开关与显性卡片；Agent 历史选择不固化到 roll。 */
export function RollReferences() {
  const { currentRoll, session, entityStore, assetStore } = useProductionFlow()
  const { roll } = currentRoll
  const [pickerOpen, setPickerOpen] = useState(false)
  const mode = rollReferenceMode(roll)
  const selected = roll.referenceAssets ?? []

  const patch = (next: Partial<typeof roll>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...next })
  }

  const candidates: ProductionReferenceAsset[] = []
  for (const character of entityStore.getCharacters()) {
    if (character.avatarAssetId) candidates.push({ assetId: character.avatarAssetId, label: `角色「${character.name}」形象图` })
    if (character.stylingAssetId) candidates.push({ assetId: character.stylingAssetId, label: `角色「${character.name}」定妆照` })
    if (character.stylingThreeViewAssetId) candidates.push({ assetId: character.stylingThreeViewAssetId, label: `角色「${character.name}」三视图` })
  }
  for (const location of entityStore.getLocations()) {
    if (location.imageAssetId) candidates.push({ assetId: location.imageAssetId, label: `场地「${location.name}」堪景图` })
    if (location.multiViewAssetId) candidates.push({ assetId: location.multiViewAssetId, label: `场地「${location.name}」多视角图` })
    if (location.topViewAssetId) candidates.push({ assetId: location.topViewAssetId, label: `场地「${location.name}」俯视布局图` })
  }
  for (const prop of entityStore.getProps()) {
    if (prop.imageAssetId) candidates.push({ assetId: prop.imageAssetId, label: `道具「${prop.name}」设定图` })
  }

  const add = (asset: ProductionReferenceAsset) => {
    const latest = session.getProductionRoll(roll.id)
    if (!latest || (latest.referenceAssets ?? []).some((item) => item.assetId === asset.assetId)) return
    session.upsertProductionRoll({ ...latest, referenceAssets: [...(latest.referenceAssets ?? []), asset] })
    setPickerOpen(false)
  }

  return (
    <section
      aria-label="参考资源"
      className="nodrag rounded-md border border-border/50 bg-muted/20 px-2.5 py-2"
      data-testid={`flow-roll-references-${roll.id}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">参考资源</span>
        <div role="radiogroup" aria-label="参考资源模式" className="flex rounded-md bg-muted p-0.5">
          {(['agent', 'manual'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              variant="ghost"
              size="xs"
              className={cn('h-6 px-2 text-[11px]', mode === value && 'bg-background shadow-sm hover:bg-background')}
              data-testid={`flow-reference-mode-${roll.id}-${value}`}
              onClick={() => patch({ referenceMode: value })}
            >
              {value === 'agent' ? 'Agent' : '显性'}
            </Button>
          ))}
        </div>
      </div>
      {mode === 'agent' ? (
        <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
          每次生成按最新提示词选择；场地固定共享。
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          {selected.map((asset) => (
            <div
              key={asset.assetId}
              className="relative w-20 overflow-hidden rounded-md border border-border/60 bg-background"
              data-testid={`flow-reference-card-${asset.assetId}`}
            >
              <img src={assetStore.url(asset.assetId)} alt={asset.label} className="aspect-video w-full object-cover" />
              <div className="truncate px-1.5 py-1 text-[10px] text-muted-foreground" title={asset.label}>{asset.label}</div>
              <Button
                variant="secondary"
                size="icon-xs"
                aria-label={`删除参考资源 ${asset.label}`}
                className="absolute right-1 top-1 size-5 rounded-full"
                data-testid={`flow-reference-remove-${asset.assetId}`}
                onClick={() => patch({ referenceAssets: selected.filter((item) => item.assetId !== asset.assetId) })}
              >
                <X />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="xs"
            className="h-10 border-dashed text-[11px]"
            data-testid={`flow-reference-add-${roll.id}`}
            onClick={() => setPickerOpen(true)}
          >
            <Plus data-icon="inline-start" />
            添加资源
          </Button>
        </div>
      )}

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>添加参考资源</DialogTitle>
            <DialogDescription>从当前剧目已有的人物、场地与道具图片中选择。</DialogDescription>
          </DialogHeader>
          {candidates.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">暂无可用的实体图片</p>
          ) : (
            <div className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto">
              {candidates.map((asset) => {
                const exists = selected.some((item) => item.assetId === asset.assetId)
                return (
                  <button
                    key={asset.assetId}
                    type="button"
                    disabled={exists}
                    className="flex items-center gap-2 rounded-md border border-border/60 p-2 text-left text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                    data-testid={`flow-reference-option-${asset.assetId}`}
                    onClick={() => add(asset)}
                  >
                    <img src={assetStore.url(asset.assetId)} alt="" className="h-12 w-16 shrink-0 rounded object-cover" />
                    <span className="min-w-0 flex-1 truncate">{asset.label}{exists ? '（已添加）' : ''}</span>
                  </button>
                )
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
