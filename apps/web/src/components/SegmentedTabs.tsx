import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

/**
 * 分段胶囊 tabs:系统内统一的 segmented 切换器(视图切换、格式切换等)。
 * 基于 shadcn Tabs(Base UI 原语),选中白底带影滑动,未选中淡色文字;
 * 选中态经 data-active/aria-selected 暴露。
 */
export function SegmentedTabs<T extends string>(props: {
  options: readonly { key: T; label: string }[]
  value: T
  onChange: (key: T) => void
  className?: string
}) {
  return (
    <Tabs value={props.value} onValueChange={(key) => props.onChange(key as T)}>
      <TabsList className={`rounded-full ${props.className ?? ''}`}>
        {props.options.map((item) => (
          <TabsTrigger key={item.key} value={item.key} className="rounded-full px-3 py-1 text-sm">
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
