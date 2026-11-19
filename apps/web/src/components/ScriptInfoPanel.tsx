import { useScriptFormatConfig } from '@dreamloom/script-react'
import type { EpisodeProjection, ScriptFormat } from '@dreamloom/script-core'
import {
  BookOpenText,
  FileText,
  TextAlignCenter,
  TextAlignLeft,
} from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '../i18n/index.js'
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
 * The neighboring share and comments tabs reserve space for future workflows;
 * their contents are intentionally empty in this interaction-only iteration.
 */
export function ScriptInfoPanel(props: ScriptInfoPanelProps) {
  const { format, onFormatChange, paged, onPagedChange, projection, charCount } = props
  const { t } = useTranslation()
  const { session } = useAppRuntime()
  const config = useScriptFormatConfig(session)

  const stats: { label: string; value: number }[] = [
    { label: t('script.infoPanel.scenes'), value: projection.stats.scenes },
    { label: t('script.infoPanel.shots'), value: props.shotCount },
    { label: t('script.infoPanel.chars'), value: charCount },
    { label: t('script.infoPanel.characters'), value: projection.stats.characters },
    { label: t('script.infoPanel.locations'), value: projection.stats.locations },
  ]

  return (
    <aside className={cn('flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4 overflow-auto p-4', props.className)}>
      <section>
        <h2 className="mb-2 text-sm font-medium">{t('script.infoPanel.view')}</h2>
        <SegmentedTabs
          className="w-full"
          listClassName="w-full"
          triggerClassName="font-normal"
          options={[
            { key: 'normal', label: t('script.infoPanel.normal'), icon: FileText },
            { key: 'paged', label: t('script.infoPanel.paged'), icon: BookOpenText },
          ]}
          value={paged ? 'paged' : 'normal'}
          onChange={(key) => onPagedChange(key === 'paged')}
        />
      </section>

      <section>
        <h2 className="mb-2 text-sm font-medium">{t('script.infoPanel.format')}</h2>
        <SegmentedTabs
          className="w-full"
          listClassName="w-full"
          triggerClassName="font-normal"
          options={[
            { key: 'hollywood', label: t('script.infoPanel.hollywood'), icon: TextAlignCenter },
            { key: 'asian', label: t('script.infoPanel.asian'), icon: TextAlignLeft },
          ]}
          value={format}
          onChange={onFormatChange}
        />
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-medium">{t('script.infoPanel.configTitle')}</h3>
          <dl className="flex flex-col gap-1 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">{t('script.infoPanel.sceneNumber')}</dt>
              <dd>
                <Switch
                  size="sm"
                  checked={config.showSceneNumbers}
                  aria-label={t('script.infoPanel.showSceneNumbers')}
                  data-testid="show-scene-numbers"
                  onCheckedChange={(checked) =>
                    session.setFormatConfig({ ...config, showSceneNumbers: checked })
                  }
                />
              </dd>
            </div>
            <div className="flex items-baseline justify-between">
              <dt className="text-muted-foreground">{t('script.infoPanel.numberingStyle')}</dt>
              <dd>{config.numberingStyle === 'asian' ? t('script.infoPanel.numberingAsian') : t('script.infoPanel.numberingHollywood')}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="mt-auto">
        <h2 className="mb-2 text-sm font-medium">{t('script.infoPanel.statsTitle')}</h2>
        <dl className="flex flex-col gap-2.5 text-sm">
          {stats.map((item) => (
            <div key={item.label} className="flex items-baseline justify-between">
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className="font-normal tabular-nums">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </aside>
  )
}
