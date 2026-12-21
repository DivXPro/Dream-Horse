import { FilmSlate as Clapperboard } from '@phosphor-icons/react'
import type { EpisodeId } from '@dreamloom/script-core'
import {
  ALL_ENTITY_SCOPES,
  EntityScopeFilter,
} from './EntityScopeFilter.js'
import { useTranslation } from '../i18n/index.js'

/** 「全部剧集」哨兵值，与 ProductionView 的预设哨兵写法一致。 */
export const ALL_EPISODES = ALL_ENTITY_SCOPES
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

  return (
    <EntityScopeFilter
      label={t('script.episode.filterBy')}
      allLabel={t('script.episode.all')}
      icon={Clapperboard}
      options={episodes}
      value={value}
      onValueChange={onValueChange}
    />
  )
}
