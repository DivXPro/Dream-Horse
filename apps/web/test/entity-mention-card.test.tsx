import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CharacterId, SetId, PropId } from '@dreamloom/script-core'
import { EntityCardById, EntityMentionCard } from '../src/components/EntityMentionCard.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

test('角色 tag 卡片渲染总览同款实体卡(名字/统计),编辑打开抽屉', async () => {
  renderWithRuntime(
    <EntityMentionCard characterId={'character_001' as CharacterId} name="林萧" close={() => {}} />,
  )
  const card = await screen.findByTestId('entity-card-character_001')
  expect(within(card).getByText('林萧')).toBeInTheDocument()
  // 场/句统计徽章与总览同源(场记板 + 对白气泡图标)。
  expect(card.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2)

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

test('角色提及卡可以从形象图直接生成定妆照', async () => {
  const runtime = createTestRuntime()
  const character = runtime.entityStore.getCharacter('character_001')!
  runtime.entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_avatar' })
  const submit = vi.fn()
  const fetchFn: typeof fetch = async (input, init) => {
    if (init?.method === 'POST') submit(String(input), JSON.parse(String(init.body)))
    return Response.json({ jobs: [], providers: [], versions: [], defaultProvider: null })
  }
  runtime.imageGen = { baseUrl: '/api', dramaId: runtime.dramaId, fetchFn }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <EntityMentionCard characterId={character.id} name={character.name} close={() => {}} />
    </AppRuntimeContext.Provider>,
  )
  const card = within(await screen.findByTestId(`entity-card-${character.id}`))
  fireEvent.click(card.getByRole('tab', { name: '服化道' }))
  fireEvent.click(card.getByRole('button', { name: '生成' }))
  await waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith(
    `/api/dramas/${runtime.dramaId}/image-gen/character-look-jobs`,
    { characterId: character.id, kind: 'three_view' },
  ))
})

test('道具提及卡已有图片时重抽直接提交，不弹二次确认', async () => {
  const runtime = createTestRuntime()
  const prop = runtime.entityStore.getProp('prop_001' as PropId)!
  runtime.entityStore.upsertProp({ ...prop, imageAssetId: 'asset_prop' })
  const submit = vi.fn()
  const fetchFn: typeof fetch = async (input, init) => {
    if (init?.method === 'POST') submit(String(input), JSON.parse(String(init.body)))
    return Response.json({ jobs: [], providers: [], versions: [], defaultProvider: null })
  }
  runtime.imageGen = { baseUrl: '/api', dramaId: runtime.dramaId, fetchFn }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <EntityMentionCard kind="prop" propId={prop.id} name={prop.name} close={() => {}} />
    </AppRuntimeContext.Provider>,
  )
  const card = within(await screen.findByTestId(`entity-card-${prop.id}`))
  fireEvent.click(card.getByRole('button', { name: '生成' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith(
    `/api/dramas/${runtime.dramaId}/image-gen/entity-image-jobs`,
    { entityId: prop.id, kind: 'prop' },
  ))
})

test('布景卡片删除主图时同步清除本地俯视图和多视角', async () => {
  const { runtime } = renderWithRuntime(
    <EntityCardById kind="set" setId={'set_001' as SetId} />,
  )
  const set = runtime.entityStore.getSet('set_001' as SetId)!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_main',
      topViewAssetId: 'asset_top',
      multiViewAssetId: 'asset_multi',
    })
  })
  const card = await screen.findByTestId('entity-card-set_001')
  await userEvent.click(within(card).getByRole('button', { name: '操作' }))
  const menu = await screen.findByRole('menu')
  expect(menu).toHaveAttribute('data-dl-mention-aux')
  await userEvent.click(within(menu).getByRole('menuitem', { name: '删除堪景图' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveAttribute('data-dl-mention-aux')
  await userEvent.click(within(dialog).getByRole('button', { name: '删除' }))

  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001' as SetId)
    expect(next?.imageAssetId).toBeUndefined()
    expect(next?.topViewAssetId).toBeUndefined()
    expect(next?.multiViewAssetId).toBeUndefined()
  })
})

test('布景卡片上传替换主图时同步清除本地俯视图和多视角', async () => {
  const { runtime } = renderWithRuntime(
    <EntityCardById kind="set" setId={'set_001' as SetId} />,
  )
  const set = runtime.entityStore.getSet('set_001' as SetId)!
  act(() => {
    runtime.entityStore.upsertSet({
      ...set,
      imageAssetId: 'asset_old_main',
      topViewAssetId: 'asset_old_top',
      multiViewAssetId: 'asset_old_multi',
    })
  })
  await screen.findByTestId('entity-card-set_001')
  fireEvent.change(screen.getByTestId('avatar-input-set_001'), {
    target: { files: [new File(['x'], 'dock.png', { type: 'image/png' })] },
  })

  await waitFor(() => {
    const next = runtime.entityStore.getSet('set_001' as SetId)
    expect(next?.imageAssetId).toBe('asset_test')
    expect(next?.topViewAssetId).toBeUndefined()
    expect(next?.multiViewAssetId).toBeUndefined()
  })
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
