import { useScriptFormatConfig } from '@dreamloom/script-react'
import type { EpisodeProjection, ScriptFormat } from '@dreamloom/script-core'
import { Switch } from '@/components/ui/switch'
import { useAppRuntime } from '../runtime.js'
import { SegmentedTabs } from './SegmentedTabs.js'

export type ScriptInfoPanelProps = {
  format: ScriptFormat
  onFormatChange: (format: ScriptFormat) => void
  paged: boolean
  onPagedChange: (paged: boolean) => void
  projection: EpisodeProjection
  charCount: number
  shotCount: number
  className?: string
}

/**
 * Right-hand info panel for the writing view: view-mode switch (普通/分页),
 * presentation-format switch, episode stats (one per row), and the format
 * config's display-facing switches (scene numbers).
 *
 * Scope note (ledger ruling): the global format-config editor is a later
 * iteration — FormatPanel is a block-level conversion panel used on circled
 * selections inside the editor, so this panel only switches format and shows
 * the config. Plain-text export lived here and was removed with the sidebar
 * rework; the capability stays in script-core (`exportDramaSnapshot` /
 * `renderEpisodeText`) for a later entry point.
 */
export function ScriptInfoPanel(props: ScriptInfoPanelProps) {
  const { format, onFormatChange, paged, onPagedChange, projection, charCount } = props
  const { session } = useAppRuntime()
  const config = useScriptFormatConfig(session)

  const stats: { label: string; value: number }[] = [
    { label: '场次数', value: projection.stats.scenes },
    { label: '分镜数', value: props.shotCount },
    { label: '字数', value: charCount },
    { label: '人物', value: projection.stats.characters },
    { label: '场地', value: projection.stats.locations },
  ]

  return (
    <aside className="flex w-72 shrink-0 flex-col gap-4 overflow-auto border-l border-border p-4">
      <section>
        <h2 className="mb-2 text-sm font-semibold">视图</h2>
        <SegmentedTabs
          className='w-full'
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
        className='w-full'
          options={[
            { key: 'hollywood', label: '好莱坞' },
            { key: 'asian', label: '亚洲' },
          ]}
          value={format}
          onChange={onFormatChange}
        />
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">剧本数据</h2>
        <dl className="flex flex-col gap-1 text-sm">
          {stats.map((item) => (
            <div key={item.label} className="flex items-baseline justify-between">
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className="font-medium tabular-nums">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">格式配置</h2>
        <dl className="flex flex-col gap-1 text-sm">
          <div className="flex items-center justify-between">
            <dt className="text-muted-foreground">场号</dt>
            <dd>
              <Switch
                size="sm"
                checked={config.showSceneNumbers}
                aria-label="显示场号"
                data-testid="show-scene-numbers"
                onCheckedChange={(checked) =>
                  session.setFormatConfig({ ...config, showSceneNumbers: checked })
                }
              />
            </dd>
          </div>
          <div className="flex items-baseline justify-between">
            <dt className="text-muted-foreground">编号风格</dt>
            <dd>{config.numberingStyle === 'asian' ? '第N场' : 'N.'}</dd>
          </div>
        </dl>
      </section>
    </aside>
  )
}
