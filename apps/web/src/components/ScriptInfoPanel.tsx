import { useSyncExternalStore } from 'react'
import { renderEpisodeText, useScriptFormatConfig } from '@dreamloom/script-react'
import { exportWorkspaceSnapshot } from '@dreamloom/script-core'
import type { EpisodeId, EpisodeProjection, ScriptFormat } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'

export type ScriptInfoPanelProps = {
  format: ScriptFormat
  onFormatChange: (format: ScriptFormat) => void
  paged: boolean
  onPagedChange: (paged: boolean) => void
  projection: EpisodeProjection
  charCount: number
  episodeId: EpisodeId
}

/** 分段胶囊 tab:选中项白底带影,未选中淡色文字;选中态经 aria-pressed 暴露。 */
function SegmentedTabs<T extends string>(props: {
  options: readonly { key: T; label: string }[]
  value: T
  onChange: (key: T) => void
}) {
  return (
    <div className="inline-flex rounded-full bg-muted p-1">
      {props.options.map((item) => {
        const active = item.key === props.value
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={active}
            className={`rounded-full px-3 py-1 text-sm transition-colors ${
              active
                ? 'bg-background font-medium text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => props.onChange(item.key)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Right-hand info panel for the writing view: view-mode switch (普通/分页),
 * presentation-format switch, save status, episode stats, read-only format
 * config, and plain-text export.
 *
 * Scope note (ledger ruling): the global format-config editor is a later
 * iteration — FormatPanel is a block-level conversion panel used on circled
 * selections inside the editor, so this panel only switches format, shows the
 * config read-only, and exports.
 */
export function ScriptInfoPanel(props: ScriptInfoPanelProps) {
  const { format, onFormatChange, paged, onPagedChange, projection, charCount, episodeId } = props
  const { session, persistence } = useAppRuntime()
  const config = useScriptFormatConfig(session)
  const persistenceState = useSyncExternalStore(
    (onStoreChange) => session.subscribe(onStoreChange),
    () => persistence.getStatus().state,
  )

  const exportEpisode = (extension: 'txt' | 'md') => {
    const episode = exportWorkspaceSnapshot(session).episodes[episodeId]
    if (!episode) return
    const text = renderEpisodeText(episode, format, config)
    const blob = new Blob([text], {
      type: extension === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${episode.title}.${extension}`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const stats: { label: string; value: number }[] = [
    { label: '场景数', value: projection.stats.scenes },
    { label: '字数', value: charCount },
    { label: '人物', value: projection.stats.characters },
    { label: '场地', value: projection.stats.locations },
  ]

  return (
    <aside className="flex w-72 shrink-0 flex-col gap-4 overflow-auto border-l border-border p-4">
      <section>
        <h2 className="mb-2 text-sm font-semibold">视图</h2>
        <SegmentedTabs
          options={[
            { key: 'normal', label: '普通' },
            { key: 'paged', label: '分页' },
          ]}
          value={paged ? 'paged' : 'normal'}
          onChange={(key) => onPagedChange(key === 'paged')}
        />
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">格式</h2>
        <SegmentedTabs
          options={[
            { key: 'hollywood', label: '好莱坞' },
            { key: 'asian', label: '亚洲' },
          ]}
          value={format}
          onChange={onFormatChange}
        />
        <p className="mt-2 text-xs text-muted-foreground">
          <span data-testid="persistence-status">persistence: {persistenceState}</span>
        </p>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">剧本数据</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          {stats.map((item) => (
            <div key={item.label} className="flex items-baseline justify-between">
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className="font-medium tabular-nums">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">导出</h2>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => exportEpisode('txt')}>
            导出 .txt
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => exportEpisode('md')}>
            导出 .md
          </Button>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">格式配置</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <div className="flex items-baseline justify-between">
            <dt className="text-muted-foreground">场号</dt>
            <dd>{config.showSceneNumbers ? '显示' : '隐藏'}</dd>
          </div>
          <div className="flex items-baseline justify-between">
            <dt className="text-muted-foreground">编号风格</dt>
            <dd>{config.numberingStyle === 'asian' ? '第N场' : 'N.'}</dd>
          </div>
          <div className="flex items-baseline justify-between">
            <dt className="text-muted-foreground">省略文本</dt>
            <dd>{config.omittedText}</dd>
          </div>
        </dl>
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">块格式面板</summary>
          <p className="mt-1">
            块格式面板在编辑器内圈选时使用；全局格式配置的编辑入口将在后续迭代提供。
          </p>
        </details>
      </section>
    </aside>
  )
}
