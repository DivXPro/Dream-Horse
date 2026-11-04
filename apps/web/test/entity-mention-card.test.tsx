import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import type { CharacterId, PropId } from '@dreamloom/script-core'
import { EntityMentionCard } from '../src/components/EntityMentionCard.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

test('人物 tag 卡片渲染总览同款实体卡(名字/统计),编辑打开抽屉', async () => {
  renderWithRuntime(
    <EntityMentionCard characterId={'character_001' as CharacterId} name="林萧" close={() => {}} />,
  )
  const card = await screen.findByTestId('entity-card-character_001')
  expect(within(card).getByText('林萧')).toBeInTheDocument()
  // 场/句统计徽章与总览同源(场记板 + 对白气泡图标)。
  expect(card.querySelector('.lucide-clapperboard')).not.toBeNull()
  expect(card.querySelector('.lucide-message-square')).not.toBeNull()

  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  // EntityEditDrawer (Sheet) 打开并载入该角色。
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByDisplayValue('林萧')).toBeInTheDocument()
  // 抽屉属于 @mention 卡片会话:带 data-dl-mention-aux,卡片的外点关闭
  // 逻辑忽略其中的交互(浮层 portal 在卡片 DOM 之外)。
  expect(dialog).toHaveAttribute('data-dl-mention-aux', '')
})

test('道具 tag 卡片渲染分类徽章;无 imageGen 时隐藏生图按钮', async () => {
  renderWithRuntime(
    <EntityMentionCard kind="prop" propId={'prop_001' as PropId} name="怀表" close={() => {}} />,
  )
  const card = await screen.findByTestId('entity-card-prop_001')
  expect(within(card).getByText('怀表')).toBeInTheDocument()
  expect(within(card).getByText('未分类')).toBeInTheDocument()
  // createTestRuntime 未配置 imageGen → 显式隐藏(不渲染「即将上线」占位)。
  expect(within(card).queryByRole('button', { name: '生图' })).toBeNull()
})

test('实体已删除(失效引用)时只渲染名字快照与提示,不给操作', async () => {
  const { runtime, ...view } = renderWithRuntime(
    <EntityMentionCard kind="prop" propId={'prop_001' as PropId} name="怀表" close={() => {}} />,
  )
  runtime.entityStore.deleteProp('prop_001' as PropId)
  const missing = await screen.findByTestId('dl-entity-mention-card')
  expect(missing.textContent).toContain('怀表')
  expect(missing.textContent).toContain('已被删除')
  expect(view.container.querySelector('[data-testid="entity-card-prop_001"]')).toBeNull()
})
