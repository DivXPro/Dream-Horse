import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createDramaSession } from '@dreamloom/script-core'
import type { DramaSnapshot, EpisodeId, ScriptNode } from '@dreamloom/script-core'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import { ScriptView } from './ScriptView.js'

const rules = { once: false, fallback: false, conditions: {}, effects: {} }
const lateChoice = { type: 'choiceOption', blockId: 'sail', groupId: 'pier-group', text: '登上渡轮', ...rules } satisfies ScriptNode
const pierJoin = { type: 'choiceJoin', blockId: 'pier-join', groupId: 'pier-group', text: '' } satisfies ScriptNode

const screenplay: DramaSnapshot = {
  dramaId: 'ferry',
  episodes: {
    'z-gate': {
      episodeId: 'z-gate',
      order: 0,
      title: '闸门',
      blocks: [
        { type: 'sceneHeading', blockId: 'heading-gate', sceneId: 'gate', intExt: 'EXT', setId: null, timeOfDay: '夜', omitted: false, text: '闸门' },
        { type: 'action', blockId: 'opening', text: '保安看向闸门。' },
        { type: 'choiceGroup', blockId: 'gate-group', text: '怎么过闸？' },
        { type: 'choiceOption', blockId: 'ask', groupId: 'gate-group', text: '问路', ...rules },
        { type: 'action', blockId: 'answer', text: '保安指向渡轮。' },
        { type: 'jump', blockId: 'to-pier', target: { kind: 'scene', id: 'pier' }, text: '' },
        { type: 'choiceOption', blockId: 'leave', groupId: 'gate-group', text: '离开', ...rules },
        { type: 'interactiveEnd', blockId: 'leave-end', text: '离开港口。' },
        { type: 'choiceOption', blockId: 'circle', groupId: 'gate-group', text: '绕一圈', ...rules },
        { type: 'jump', blockId: 'back-to-gate', target: { kind: 'block', id: 'gate-group' }, text: '' },
        { type: 'choiceJoin', blockId: 'gate-join', groupId: 'gate-group', text: '' },
      ],
    },
    'a-pier': {
      episodeId: 'a-pier',
      order: 1,
      title: '码头',
      blocks: [
        { type: 'sceneHeading', blockId: 'heading-pier', sceneId: 'pier', intExt: 'EXT', setId: null, timeOfDay: '夜', omitted: false, text: '码头' },
        { type: 'choiceGroup', blockId: 'pier-group', text: '怎么渡海？' },
        { type: 'choiceOption', blockId: 'wait', groupId: 'pier-group', text: '等天亮', ...rules },
        lateChoice,
        pierJoin,
        { type: 'interactiveEnd', blockId: 'pier-end', text: '渡轮驶离码头。' },
      ],
    },
  },
}

function mount(episodeId: EpisodeId = 'z-gate') {
  location.hash = `#/dramas/ferry/episodes/${episodeId}?view=paged`
  const session = createDramaSession(screenplay)
  const runtime = { ...createTestRuntime(), dramaId: 'ferry', session }
  const view = render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)
  return {
    session,
    block: (id: string) => view.container.querySelector<HTMLElement>(`.ProseMirror [data-block-id="${id}"]`)!,
  }
}

const panel = () => within(screen.getByTestId('script-right-panel'))
const pick = (name: string) => fireEvent.click(panel().getByRole('button', { name }))

async function branchAction(block: HTMLElement, name: string) {
  fireEvent.contextMenu(block)
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

async function openPlaytest(block: ReturnType<typeof mount>['block'], groupId = 'gate-group') {
  await waitFor(() => expect(block(groupId)).toBeInTheDocument())
  await branchAction(block(groupId), '在试玩中查看')
}

test('omits text playtest from the regular screenplay toolbar', () => {
  mount()
  expect(within(screen.getByTestId('script-right-toolbar')).queryByRole('button', { name: '文本试玩' })).not.toBeInTheDocument()
})

test('starts from the whole drama and locates sources across episodes and through collapsed branches', async () => {
  const { block } = mount('a-pier')
  await openPlaytest(block, 'pier-group')
  expect(await panel().findByText('保安看向闸门。')).toBeVisible()
  expect(screen.getByTestId('script-view')).toHaveAttribute('data-playtest-open', 'true')
  expect(panel().getByText('怎么过闸？')).toBeVisible()
  pick('问路')
  expect(panel().getByRole('button', { name: '登上渡轮' })).toBeEnabled()

  pick('保安指向渡轮。')
  await waitFor(() => expect(block('answer')).toHaveClass('dl-locate-flash'))
  expect(location.hash).toBe('#/dramas/ferry/episodes/z-gate?view=paged')
  await branchAction(block('ask'), '折叠分支')
  await branchAction(block('gate-group'), '折叠分支')
  expect(block('answer').closest('.dl-branch-hidden')).not.toBeNull()
  pick('保安指向渡轮。')
  await waitFor(() => expect(block('answer').closest('.dl-branch-hidden')).toBeNull())

  fireEvent.click(screen.getByRole('button', { name: '便签' }))
  expect(screen.getByTestId('script-view')).not.toHaveAttribute('data-playtest-open')
  await openPlaytest(block)
  pick('登上渡轮')
  expect(panel().getByText('渡轮驶离码头。')).toBeVisible()
  pick('渡轮驶离码头。')
  await waitFor(() => expect(block('pier-end')).toHaveClass('dl-locate-flash'))
  pick('退回上次选择')
  expect(panel().getByRole('button', { name: '登上渡轮' })).toBeEnabled()
  pick('重新开始')
  expect(panel().getByRole('button', { name: '问路' })).toBeEnabled()
})

test('opens a choice group in playtest without advancing the route', async () => {
  const { block } = mount('a-pier')
  await waitFor(() => expect(block('pier-group')).toBeInTheDocument())
  await branchAction(block('pier-group'), '在试玩中查看')
  expect(await panel().findByText('当前路线尚未到达此选择组。')).toBeVisible()
  expect(panel().getByRole('button', { name: '问路' })).toBeEnabled()
  expect(location.hash).toBe('#/dramas/ferry/episodes/a-pier?view=paged')
  pick('问路')
  await branchAction(block('pier-group'), '在试玩中查看')
  expect(panel().queryByText('当前路线尚未到达此选择组。')).toBeNull()
  expect(panel().getByRole('button', { name: '登上渡轮' })).toBeEnabled()
})

test('viewing a repeated group scrolls to its latest transcript occurrence', async () => {
  const { block } = mount()
  await openPlaytest(block)
  await panel().findByRole('button', { name: '绕一圈' })
  pick('绕一圈')
  const transcript = panel().getByRole('list', { name: '试玩记录' })
  const [first, latest] = within(transcript).getAllByRole('button', { name: '怎么过闸？' })
  const firstRow = first!.closest('li')!
  const latestRow = latest!.closest('li')!
  const viewport = transcript.parentElement!
  viewport.scrollTop = 0
  vi.spyOn(firstRow, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 24, 240, 30))
  vi.spyOn(latestRow, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 120, 240, 30))
  await branchAction(block('gate-group'), '在试玩中查看')
  expect(viewport.scrollTop).toBe(112)
  expect(panel().getByRole('button', { name: '绕一圈' })).toBeEnabled()
})

test('updates already-read text in place and restores choices after failed replays and compilation', async () => {
  const { session, block } = mount()
  await openPlaytest(block)
  const opening = await panel().findByRole('button', { name: '保安看向闸门。' })
  pick('问路')
  const choice = panel().getByRole('button', { name: '登上渡轮' })
  const scroll = panel().getByRole('list', { name: '试玩记录' }).parentElement!
  scroll.scrollTop = 32
  opening.focus()
  act(() => { session.transaction(() => session.setBlockText('opening', '保安打开了闸门。'), 'edit opening') })
  expect(await panel().findByText('正在更新试玩…')).toBeVisible()
  expect(choice).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(choice)
  expect(await panel().findByRole('button', { name: '保安打开了闸门。' })).toBe(opening)
  expect(opening).toHaveFocus()
  expect(scroll.scrollTop).toBe(32)
  expect(panel().queryByText('渡轮驶离码头。')).toBeNull()
  pick('登上渡轮')

  act(() => { session.transaction(() => session.deleteBlockNode('sail'), 'remove option') })
  expect(await panel().findByText('上次选择的选项已删除。')).toBeVisible()
  expect(panel().queryByText('渡轮驶离码头。')).toBeNull()
  act(() => { session.transaction(() => session.insertContentBlocks({
    episodeId: 'a-pier', sceneId: 'pier', afterBlockId: 'wait', nodes: [lateChoice],
  }), 'restore option') })
  expect(await panel().findByText('渡轮驶离码头。')).toBeVisible()

  act(() => { session.transaction(() => session.deleteBlockNode('pier-join'), 'remove join') })
  const diagnostic = await panel().findByRole('button', { name: '分支结构不完整。' })
  expect(panel().getByText('渡轮驶离码头。')).toBeVisible()
  fireEvent.click(diagnostic)
  await waitFor(() => expect(block('pier-group')).toHaveClass('dl-locate-flash'))
  act(() => { session.transaction(() => session.insertContentBlocks({
    episodeId: 'a-pier', sceneId: 'pier', afterBlockId: 'sail', nodes: [pierJoin],
  }), 'restore join') })
  await waitFor(() => expect(diagnostic).not.toBeInTheDocument())
  expect(panel().getByText('渡轮驶离码头。')).toBeVisible()
})

test('shows a broken jump and keeps other routes playable', async () => {
  const { session, block } = mount()
  await openPlaytest(block)
  await panel().findByRole('button', { name: '问路' })
  pick('问路')
  pick('登上渡轮')
  act(() => { session.transaction(() => {
    session.deleteBlockNode('to-pier')
    session.insertContentBlocks({
      episodeId: 'z-gate', sceneId: 'gate', afterBlockId: 'answer',
      nodes: [{ type: 'jump', blockId: 'to-pier', target: { kind: 'scene', id: 'missing' }, text: '' }],
    })
  }, 'break jump') })
  fireEvent.click(await panel().findByRole('button', { name: '跳转目标已失效。' }))
  await waitFor(() => expect(block('to-pier')).toHaveClass('dl-locate-flash'))
  pick('离开')
  expect(panel().getByText('离开港口。')).toBeVisible()
})

test.each(['choose', 'back'])('uses the consumed prefix to %s after a replay interruption', async (action) => {
  const { session, block } = mount()
  await openPlaytest(block)
  await panel().findByRole('button', { name: '问路' })
  pick('问路')
  pick('登上渡轮')

  act(() => { session.transaction(() => session.deleteBlockNode('sail'), 'remove option') })
  await panel().findByText('上次选择的选项已删除。')
  if (action === 'choose') {
    pick('等天亮')
  } else {
    pick('退回上次选择')
    expect(panel().getByRole('button', { name: '问路' })).toBeEnabled()
  }
  act(() => { session.transaction(() => session.insertContentBlocks({
    episodeId: 'a-pier', sceneId: 'pier', afterBlockId: 'wait', nodes: [lateChoice],
  }), 'restore option') })
  await panel().findByText('正在更新试玩…')
  await waitFor(() => expect(panel().queryByText('正在更新试玩…')).toBeNull())

  expect(panel().queryByRole('button', { name: /已选.*登上渡轮/ })).toBeNull()
  if (action === 'choose') {
    expect(panel().getByRole('button', { name: /已选.*等天亮/ })).toBeVisible()
    expect(panel().getByText('渡轮驶离码头。')).toBeVisible()
  } else {
    pick('问路')
    expect(panel().getByRole('button', { name: '登上渡轮' })).toBeEnabled()
  }
})
