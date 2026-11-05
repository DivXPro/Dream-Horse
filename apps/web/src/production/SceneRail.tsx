import { cn } from '@/lib/utils'

export type SceneRailItem = {
  sceneId: string
  title: string
  /** 制片分镜数。 */
  shotCount: number
  /** 剧本里标为 OMITTED 的场:置灰 + 角标,仅显示过滤控制其显隐。 */
  omitted?: boolean
}

/**
 * 顶部场次 tabs(参考 Laper,从左侧导航栏移到顶部横排):每场次一个 tab,
 * 点击切换当前画布,只显示序号/场名/分镜数。OMITTED 的场由 ProductionView
 * 的「已省略」开关控制是否进入本列表,进入时置灰并带 OMITTED 角标。
 * 就绪状态不在 tab 上展示,见画布开拍节点的就绪清单。
 */
export function SceneRail({
  items,
  activeSceneId,
  onSelect,
}: {
  items: SceneRailItem[]
  activeSceneId: string | null
  onSelect(sceneId: string): void
}) {
  return (
    <nav
      aria-label="场次导航"
      data-testid="scene-rail"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-sidebar px-6 py-1.5 backdrop-blur-xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {items.map((item, index) => {
        const active = item.sceneId === activeSceneId
        return (
          <div
            key={item.sceneId}
            data-omitted={item.omitted ? 'true' : undefined}
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs',
              active ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50',
              item.omitted && 'opacity-50',
            )}
          >
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5 text-left"
              aria-current={active ? 'true' : undefined}
              data-testid={`scene-rail-item-${item.sceneId}`}
              onClick={() => onSelect(item.sceneId)}
            >
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="max-w-40 truncate font-medium" title={item.title}>
                {item.title}
              </span>
              {item.omitted ? (
                <span className="shrink-0 rounded border border-border px-1 font-mono text-[9px] text-muted-foreground">
                  OMITTED
                </span>
              ) : (
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {item.shotCount > 0 ? `${item.shotCount}镜` : ''}
                </span>
              )}
            </button>
          </div>
        )
      })}
    </nav>
  )
}
