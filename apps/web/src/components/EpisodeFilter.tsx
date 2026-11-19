import { FilmSlate as Clapperboard } from '@phosphor-icons/react'
import type { EpisodeId } from '@dreamloom/script-core'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { useTranslation } from '../i18n/index.js'

/** 「全部剧集」哨兵值，与 ProductionView 的预设哨兵写法一致。 */
export const ALL_EPISODES = 'all' as const
export type EpisodeFilterValue = EpisodeId | typeof ALL_EPISODES
export type EpisodeFilterOption = { id: EpisodeId; title: string }

/**
 * 实体总览的剧集筛选器：受控 Select，选项为「全部剧集」+ 各集标题。
 * 无剧集时不渲染（会话不变量至少一集，这里只做防御）。
 */
export function EpisodeFilter({
  episodes,
  value,
  onValueChange,
}: {
  episodes: readonly EpisodeFilterOption[]
  value: EpisodeFilterValue
  onValueChange: (value: EpisodeFilterValue) => void
}) {
  const { t } = useTranslation()
  if (episodes.length === 0) return null

  const allLabel = t('script.episode.all')
  const selectedTitle =
    value === ALL_EPISODES
      ? allLabel
      : (episodes.find((episode) => episode.id === value)?.title ?? allLabel)

  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next === null) return
        onValueChange(next as EpisodeFilterValue)
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={t('script.episode.filterBy')}
        className="min-w-32 max-w-64 data-[size=sm]:h-8"
      >
        <Clapperboard className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">{selectedTitle}</span>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectItem value={ALL_EPISODES}>{allLabel}</SelectItem>
        {episodes.map((episode) => (
          <SelectItem key={episode.id} value={episode.id}>
            {episode.title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
