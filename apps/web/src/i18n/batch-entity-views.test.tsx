import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { createMemoryEntityStore, createDramaSession } from '@dreamloom/script-core'
import { getI18n, initI18n } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { SetsView } from '../views/SetsView.js'
import { CharactersView } from '../views/CharactersView.js'
import { PropsView } from '../views/PropsView.js'
import { WorldbuildingView } from '../views/WorldbuildingView.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { createTestRuntime, renderWithRuntime } from '../../test/helpers.js'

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

describe('batch B4b entity views + worldbuilding i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    location.hash = '#/dramas/dreamloom'
    await initI18n()
  })

  test('en:WorldbuildingView 模板卡名称/描述与空态渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    const { baseElement } = renderWithRuntime(<WorldbuildingView />)
    expect(screen.getByText('Official templates')).toBeInTheDocument()
    expect(screen.getByText('Short drama')).toBeInTheDocument()
    expect(screen.getByText('Feature film')).toBeInTheDocument()
    expect(
      screen.getByText('Focus on the high concept, core conflict, and strong relational order'),
    ).toBeInTheDocument()
    expect(screen.getByText('Map out the era, society, culture, and faction landscape')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply Short drama template' })).toBeInTheDocument()
    expect(screen.getByText('No worldbuilding settings yet')).toBeInTheDocument()
    expect(screen.getByText('Create a setting, or start from an official template')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New setting' })).toBeInTheDocument()
    expect(baseElement.textContent ?? '').not.toMatch(/[一-鿿]/)
  })

  test('zh-CN:WorldbuildingView 模板卡回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderWithRuntime(<WorldbuildingView />)
    expect(screen.getByText('官方模板')).toBeInTheDocument()
    expect(screen.getByText('短剧')).toBeInTheDocument()
    expect(screen.getByText('故事片')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '应用短剧模板' })).toBeInTheDocument()
    expect(screen.getByText('还没有世界观设定')).toBeInTheDocument()
  })

  test('en:应用模板时种入 DB 的设定名称与内容为当前界面语言', async () => {
    await getI18n().changeLanguage('en')
    const { runtime } = renderWithRuntime(<WorldbuildingView />)
    fireEvent.click(screen.getByRole('button', { name: 'Apply Short drama template' }))
    await waitFor(() => expect(runtime.entityStore.getWorldbuildingSettings()).toHaveLength(4))
    const names = runtime.entityStore.getWorldbuildingSettings().map((setting) => setting.name)
    expect(names).toContain('Core conflict')
    expect(names).toContain('Story rules')
    expect(
      runtime.entityStore.getWorldbuildingSettings().every((setting) => !/[一-鿿]/.test(setting.name + setting.content)),
    ).toBe(true)
  })

  test('en:SetsView 空态渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    const runtime = createTestRuntime()
    act(() => {
      runtime.entityStore.deleteSet('set_001')
      runtime.entityStore.deleteSet('set_002')
    })
    const { baseElement } = render(
      <AppRuntimeContext.Provider value={runtime}>
        <SetsView />
      </AppRuntimeContext.Provider>,
    )
    expect(screen.getByText('Find a place for your story')).toBeInTheDocument()
    expect(
      screen.getByText('Create sets, organize scene descriptions and scout images, and give every world a clear shape.'),
    ).toBeInTheDocument()
    // 头部按钮 + 空态行动按钮同名
    expect(screen.getAllByRole('button', { name: 'New set' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Set list' })).toBeInTheDocument()
    expect(baseElement.textContent ?? '').not.toMatch(/[一-鿿]/)
  })

  test('en:CharactersView 与 PropsView 标签渲染英文', async () => {
    await getI18n().changeLanguage('en')
    const characters = renderWithRuntime(<CharactersView />)
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Relationship map' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New character' })).toBeInTheDocument()
    characters.unmount()

    const props = renderWithRuntime(<PropsView />)
    expect(screen.getByRole('tab', { name: 'Prop list' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New prop' })).toBeInTheDocument()
    // 种子道具名(怀表)是数据非 UI 文案,不纳入无中文断言
    expect(screen.getByText('Uncategorized')).toBeInTheDocument()
    props.unmount()
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(entity + worldbuilding)', () => {
    assertSameInterpolationVars(zhCN.entity, en.entity, 'entity')
    assertSameInterpolationVars(zhCN.worldbuilding, en.worldbuilding, 'worldbuilding')
  })
})
