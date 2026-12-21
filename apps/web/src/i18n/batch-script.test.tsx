import '@testing-library/jest-dom/vitest'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import type { CharacterId, EpisodeId, PropId } from '@dreamloom/script-core'
import { getI18n, initI18n } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { EntityMentionCard } from '../components/EntityMentionCard.js'
import { EpisodeSwitcher } from '../components/EpisodeSwitcher.js'
import { EpisodeFilter } from '../components/EpisodeFilter.js'
import { renderWithRuntime } from '../../test/helpers.js'

function interpolationVars(template: string): string[] {
  return [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]!).sort()
}

function assertSameInterpolationVars(zh: unknown, enValue: unknown, path: string): void {
  if (typeof zh === 'string' && typeof enValue === 'string') {
    expect(interpolationVars(enValue), `${path} 插值变量集合必须与 zh 一致`).toEqual(
      interpolationVars(zh),
    )
    return
  }
  if (zh && enValue && typeof zh === 'object' && typeof enValue === 'object') {
    for (const key of Object.keys(zh)) {
      assertSameInterpolationVars(
        (zh as Record<string, unknown>)[key],
        (enValue as Record<string, unknown>)[key],
        `${path}.${key}`,
      )
    }
    return
  }
  throw new Error(`语言包结构不一致:${path}`)
}

describe('batch B3 script editor chrome i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    location.hash = '#/dramas/dreamloom'
    await initI18n()
  })

  test('en:EntityMentionCard 失效实体提示渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    const { container } = renderWithRuntime(
      <EntityMentionCard characterId={'missing-char' as CharacterId} name="Ghost" close={() => {}} />,
    )
    expect(screen.getByText('This character has been deleted')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toMatch(/[一-鿿]/)
  })

  test('zh-CN:EntityMentionCard 失效实体提示回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderWithRuntime(
      <EntityMentionCard kind="prop" propId={'missing-prop' as PropId} name="Old prop" close={() => {}} />,
    )
    expect(screen.getByText('该道具已被删除')).toBeInTheDocument()
  })

  test('en:EpisodeSwitcher 触发器与标题渲染英文', async () => {
    await getI18n().changeLanguage('en')
    renderWithRuntime(<EpisodeSwitcher episodeId={runtimeEpisodeId()} />)
    expect(screen.getByText('Episodes')).toBeInTheDocument()
    expect(screen.getByTestId('episode-create')).toHaveAccessibleName('New episode')
  })

  test('zh-CN:EpisodeSwitcher 触发器回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderWithRuntime(<EpisodeSwitcher episodeId={runtimeEpisodeId()} />)
    expect(screen.getByText('剧集')).toBeInTheDocument()
    expect(screen.getByTestId('episode-create')).toHaveAccessibleName('新建集')
  })

  test('en:EpisodeFilter 全部剧集选项渲染英文', async () => {
    await getI18n().changeLanguage('en')
    renderWithRuntime(
      <EpisodeFilter
        episodes={[{ id: 'ep-1' as EpisodeId, title: 'Pilot' }]}
        value="all"
        onValueChange={() => {}}
      />,
    )
    expect(screen.getByRole('combobox')).toHaveAccessibleName('Filter by episode')
    expect(screen.getByText('All episodes')).toBeInTheDocument()
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(script)', () => {
    assertSameInterpolationVars(zhCN.script, en.script, 'script')
  })
})

function runtimeEpisodeId(): EpisodeId {
  // EpisodeSwitcher 需要有效的当前集 id;种子剧本固定为 episode_001。
  return 'episode_001' as EpisodeId
}
