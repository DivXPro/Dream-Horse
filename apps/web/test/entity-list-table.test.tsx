import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Package } from '@phosphor-icons/react'
import { EntityListTable } from '../src/components/EntityListTable.js'
import type { EntityListRow } from '../src/components/EntityListTable.js'

test('渲染表头、行图片与编辑动作', () => {
  const onEdit = vi.fn()
  const rows: EntityListRow[] = [
    {
      id: 'prop_1',
      name: '旧怀表',
      classification: '关键道具',
      description: '停在十一点',
      imageUrl: '/asset/1',
    },
  ]
  render(
    <EntityListTable rows={rows} classificationLabel="分类" emptyIcon={Package} onEdit={onEdit} />,
  )
  expect(screen.getByRole('columnheader', { name: '分类' })).toBeInTheDocument()
  expect(screen.getByRole('img', { name: '旧怀表' })).toHaveAttribute('src', '/asset/1')
  fireEvent.click(screen.getByRole('button', { name: '编辑旧怀表' }))
  expect(onEdit).toHaveBeenCalledWith('prop_1')
})

test('无图行渲染图标占位且不渲染图片', () => {
  const rows: EntityListRow[] = [
    { id: 'prop_2', name: '褪色戏票', classification: '未分类', description: '' },
  ]
  const { container } = render(
    <EntityListTable rows={rows} classificationLabel="分类" emptyIcon={Package} onEdit={vi.fn()} />,
  )
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('.border-dashed')).toBeInTheDocument()
})
