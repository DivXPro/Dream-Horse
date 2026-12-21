import '@testing-library/jest-dom/vitest'
import { screen } from '@testing-library/react'
import { Circle } from '@phosphor-icons/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { getI18n, initI18n } from './index.js'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'
import { EntityCardGrid } from '../components/EntityCardGrid.js'
import { EntityListTable } from '../components/EntityListTable.js'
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

describe('batch B4a entity editing components i18n', () => {
  beforeEach(async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    location.hash = '#/dramas/dreamloom'
    await initI18n()
  })

  test('en:EntityEditDrawer 新建角色抽屉渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    const { baseElement } = renderWithRuntime(
      <EntityEditDrawer kind="character" isNew open onOpenChange={() => {}} />,
    )
    expect(screen.getByText('New character')).toBeInTheDocument()
    expect(screen.getByLabelText('Character name')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Gender' })).toBeInTheDocument()
    expect(screen.getByLabelText('Age')).toBeInTheDocument()
    expect(screen.getByLabelText('Occupation / role')).toBeInTheDocument()
    expect(screen.getByLabelText('Appearance')).toBeInTheDocument()
    expect(baseElement.textContent ?? '').not.toMatch(/[一-鿿]/)
  })

  test('zh-CN:EntityEditDrawer 新建角色抽屉回验原中文', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderWithRuntime(<EntityEditDrawer kind="character" isNew open onOpenChange={() => {}} />)
    expect(screen.getByText('新建角色')).toBeInTheDocument()
    expect(screen.getByLabelText('角色名称')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '性别' })).toBeInTheDocument()
  })

  test('en:EntityCardGrid 空态与卡片操作文案渲染英文且无中文残留', async () => {
    await getI18n().changeLanguage('en')
    const empty = renderWithRuntime(
      <EntityCardGrid items={[]} onEdit={() => {}} onUpload={() => {}} />,
    )
    expect(empty.baseElement.textContent ?? '').not.toMatch(/[一-鿿]/)

    const { baseElement } = renderWithRuntime(
      <EntityCardGrid
        items={[{ id: 'loc-1', name: 'Tea house', stats: [], placeholderVariant: 'icon' }]}
        onEdit={() => {}}
        onUpload={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: 'Upload portrait of Tea house' })).toBeInTheDocument()
    expect(baseElement.textContent ?? '').not.toMatch(/[一-鿿]/)
  })

  test('zh-CN:EntityCardGrid 上传按钮使用中文无障碍名称', async () => {
    await getI18n().changeLanguage('zh-CN')
    renderWithRuntime(
      <EntityCardGrid
        items={[{ id: 'loc-1', name: '茶馆', stats: [], placeholderVariant: 'icon' }]}
        onEdit={() => {}}
        onUpload={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: '上传茶馆形象' })).toBeInTheDocument()
  })

  test('en:EntityListTable 表头渲染英文', async () => {
    await getI18n().changeLanguage('en')
    renderWithRuntime(
      <EntityListTable rows={[]} classificationLabel="Kind" emptyIcon={Circle} onEdit={() => {}} />,
    )
    expect(screen.getByRole('columnheader', { name: 'Image' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Kind' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Description' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument()
  })

  test('en 语言包模板插值变量集合与 zh 完全一致(entity)', () => {
    assertSameInterpolationVars(zhCN.entity, en.entity, 'entity')
  })
})
