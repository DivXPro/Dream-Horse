import type { ComponentType } from 'react'
import type { IconWeight } from '@phosphor-icons/react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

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
    icon?: ComponentType<{ className?: string; weight?: IconWeight }>
  }[]
  value: T
  onChange: (key: T) => void
  className?: string
  listClassName?: string
  triggerClassName?: string
  compact?: boolean
  accent?: boolean
}) {
  return (
    <Tabs className={cn('min-w-0', props.className)} value={props.value} onValueChange={(key) => props.onChange(key as T)}>
      <TabsList
        className={cn(
          'h-11 max-w-full rounded-lg p-0.5',
          props.compact && 'group-data-horizontal/tabs:h-12 min-w-0 gap-0.5 overflow-hidden',
          props.listClassName,
        )}
      >
        {props.options.map((item) => {
          const Icon = item.icon
          return (
            <TabsTrigger
              accent={props.accent === true}
              key={item.key}
              value={item.key}
              title={props.compact ? item.label : undefined}
              className={cn(
                'rounded-md py-1',
                props.compact
                  ? 'min-w-0 flex-1 basis-0 flex-col gap-1.5 overflow-hidden px-1.5 py-1 text-[11px] leading-none'
                  : 'px-5 text-sm',
                props.triggerClassName,
              )}
            >
              {Icon && (props.compact
                ? <Icon className="size-4" weight={item.key === props.value ? 'fill' : 'light'} />
                : <Icon />)}
              <span className={props.compact ? 'min-w-0 truncate' : undefined}>
                {item.label}
              </span>
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
}
