import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { SceneId } from '@dreamloom/script-core'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  getEpisodeProjection,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { ScriptOutline } from '../index.js'
import { setScriptLanguage } from '../i18n/index.js'

function renderOutline(
  format: 'hollywood' | 'asian' = 'hollywood',
  selectedSceneId?: SceneId,
) {
  const session = createDramaSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const projection = getEpisodeProjection(session, dictionary, 'episode_001')
  render(
    <ScriptOutline
      session={session}
      projection={projection}
      editor={null}
      format={format}
      selectedSceneId={selectedSceneId ?? null}
    />,
  )
  return { outline: screen.getByTestId('dl-outline'), session, dictionary }
}

function mainButtons(outline: HTMLElement): HTMLButtonElement[] {
  return [...outline.querySelectorAll<HTMLButtonElement>('.dl-outline-main')]
}

describe('ScriptOutline 固定亚洲格式', () => {
  it('renders number + location with a muted time/IO meta, regardless of editor format', () => {
    // 即使编辑器格式是好莱坞,大纲也固定按亚洲格式渲染
    const { outline } = renderOutline('hollywood')
    const first = within(outline).getAllByRole('button')[0]!
    // 序列号(数字+点)+ 亚洲顺序:地点在前,日夜/场内外在后
    expect(first.textContent).toBe('1. 旧货码头 夜 内')
    // 场内外、日夜用更浅色的 meta 呈现;地点保持正常色
    const meta = first.querySelector('.dl-outline-meta')
    expect(meta).not.toBeNull()
    expect(meta!.textContent).toBe('夜 内')
    expect(meta!.textContent).not.toContain('旧货码头')
  })

  it('numbers every scene and renders 外/日 meta for scene 2 in asian format too', () => {
    const { outline } = renderOutline('asian')
    const buttons = mainButtons(outline)
    expect(buttons[1]!.textContent).toBe('2. 茶馆后门 日 外')
    expect(buttons[2]!.textContent).toMatch(/^3\. /)
  })

  it('falls back to the raw heading text when it does not parse', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    // 自由文本场标题(无 内景./INT. 等标记),解析不出结构化字段
    session.insertSceneHeading({
      episodeId: 'episode_001',
      afterSceneId: 'scene_003',
      heading: { intExt: 'INT', timeOfDay: '', text: '自由书写的场景' },
    })
    const projection = getEpisodeProjection(session, dictionary, 'episode_001')
    render(
      <ScriptOutline session={session} projection={projection} editor={null} format="asian" />,
    )
    const last = mainButtons(screen.getByTestId('dl-outline')).at(-1)!
    expect(last.textContent).toContain('自由书写的场景')
    expect(last.querySelector('.dl-outline-meta')).toBeNull()
  })

  it('keeps the complete scene heading in the shared single-line scrolling text', () => {
    const { outline } = renderOutline()
    const first = within(outline).getAllByRole('button')[0]!
    const clip = first.querySelector('.dl-hover-scroll')
    const text = clip?.firstElementChild
    expect(text).toHaveClass('dl-hover-scroll-text')
    expect(text?.textContent).toBe('1. 旧货码头 夜 内')
    expect(text?.querySelector('.dl-outline-meta')?.textContent).toBe('夜 内')
  })

  it('translates a non-preset time of day instead of leaking the stored text', () => {
    // Agent 写出的时段是自由文本(「晨」「昏」)或英文 tokens(NIGHT)。左侧场次
    // 列表必须把已知写法翻译成当前语言,落库值不动。
    setScriptLanguage('en')
    try {
      const session = createDramaSession(seedFeatureFilm())
      const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
      session.insertSceneHeading({
        episodeId: 'episode_001',
        afterSceneId: 'scene_003',
        heading: { intExt: 'EXT', timeOfDay: '晨', text: '外景. 天台 - 晨' },
      })
      const projection = getEpisodeProjection(session, dictionary, 'episode_001')
      render(
        <ScriptOutline session={session} projection={projection} editor={null} format="asian" />,
      )
      const last = mainButtons(screen.getByTestId('dl-outline')).at(-1)!
      expect(last.querySelector('.dl-outline-meta')?.textContent).toBe('MORNING EXT')
    } finally {
      setScriptLanguage('zh-CN')
    }
  })

  it('uses a hook rail for the selected scene and a dimmer rail on hover or focus', () => {
    // jsdom 无布局,导轨可见性依赖几何信息;注入伪矩形模拟真实行高。
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.hasAttribute('data-hook-sidebar')) return new DOMRect(0, 100, 240, 400)
      if (this.hasAttribute('data-hook-sidebar-item')) return new DOMRect(0, 100, 240, 30)
      return new DOMRect(0, 0, 0, 0)
    })
    const { outline } = renderOutline('asian', 'scene_002' as SceneId)
    const sidebar = outline.parentElement!
    const buttons = mainButtons(outline)

    expect(sidebar).toHaveAttribute('data-hook-sidebar')
    expect(within(sidebar).getByTestId('hook-sidebar-active-rail')).toHaveAttribute(
      'data-visible',
      'true',
    )
    expect(buttons[1]).toHaveAttribute('data-hook-sidebar-item')
    expect(buttons[1]).toHaveAttribute('aria-current', 'true')

    const hoverRail = within(sidebar).getByTestId('hook-sidebar-hover-rail')
    expect(hoverRail).toHaveAttribute('data-visible', 'false')
    fireEvent.mouseOver(buttons[0]!)
    expect(hoverRail).toHaveAttribute('data-visible', 'true')
    fireEvent.mouseLeave(sidebar)
    expect(hoverRail).toHaveAttribute('data-visible', 'false')

    fireEvent.focus(buttons[0]!)
    expect(hoverRail).toHaveAttribute('data-visible', 'true')
    fireEvent.blur(buttons[0]!)
    expect(hoverRail).toHaveAttribute('data-visible', 'false')
  })
})
