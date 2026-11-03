import type { ComponentType } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

/**
 * 分段胶囊 tabs:系统内统一的 segmented 切换器(视图切换、格式切换等)。
 * 基于 shadcn Tabs(Base UI 原语),选中白底带影滑动,未选中淡色文字;
 * 选中态经 data-active/aria-selected 暴露。options 可带 icon(如
 * 剧本/分镜切换),图标走 TabsTrigger 基类的 svg 尺寸约定。
 */
export function SegmentedTabs<T extends string>(props: {
  options: readonly {
    key: T
    label: string
    icon?: ComponentType<{ className?: string }>
  }[]
  value: T
  onChange: (key: T) => void
  className?: string
  triggerClassName?: string
}) {
  return (
    <Tabs value={props.value} onValueChange={(key) => props.onChange(key as T)}>
      <TabsList className={`h-11 rounded-lg p-0.5 ${props.className ?? ''}`}>
        {props.options.map((item) => {
          const Icon = item.icon
          return (
            <TabsTrigger
              key={item.key}
              value={item.key}
              className={`rounded-md px-5 py-1 text-sm ${props.triggerClassName ?? ''}`}
            >
              {Icon && <Icon />}
              {item.label}
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
}
