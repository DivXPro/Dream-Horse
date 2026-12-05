import { act, fireEvent, render, screen, within } from '@testing-library/react'
import {
  appendBlocks,
  createDramaSession,
  createInitialDramaSession,
  INTERACTIVE_SCRIPT_ID,
  type InteractiveProject,
  type NodeRef,
} from '@dreamloom/script-core'
import { expect, test } from 'vitest'
import { createTestRuntime } from '../../test/helpers.js'
import { parseHash } from '../router.js'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import { InteractiveStoryboardView } from './InteractiveStoryboardView.js'

function makeStoryboardFixture(editProject?: (project: InteractiveProject) => void) {
  const runtime = createTestRuntime()
  const session = createInitialDramaSession({
    dramaId: runtime.dramaId,
    medium: 'interactive',
    title: '末班渡轮',
  })
  const warehouse = session.getInteractiveProject()!.flows[0]!
  const pier = session.addInteractiveFlow('渡口')
  const arrivalNode = session.addInteractiveNode(warehouse.id, { name: '开门', x: 0, y: 0 })
  const departureNode = session.addInteractiveNode(pier.id, { name: '开门', x: 0, y: 0 })
  session.updateInteractiveNode({ flowId: warehouse.id, nodeId: arrivalNode.id }, { media: { kind: 'video' } })
  session.updateInteractiveNode({ flowId: pier.id, nodeId: departureNode.id }, { media: { kind: 'video' } })
  const project = session.getInteractiveProject()!
  editProject?.(project)
  const restored = createDramaSession({ ...session.exportSnapshot(), interactiveProject: project })
  return {
    runtime: { ...runtime, medium: 'interactive', session: restored } satisfies AppRuntime,
    arrival: arrivalNode.sceneId,
    departure: departureNode.sceneId,
    warehouseFlowId: warehouse.id,
    requestedDepartureRef: { flowId: pier.id, nodeId: departureNode.id } satisfies NodeRef,
  }
}

test('opens the requested same-name node and creates shots only in its scene', () => {
  const { runtime, arrival, departure, requestedDepartureRef } = makeStoryboardFixture()
  const route = parseHash(
    `#/dramas/dreamloom/storyboard?flow=${requestedDepartureRef.flowId}&node=${requestedDepartureRef.nodeId}`,
  )
  if (route.name !== 'storyboard' || !route.nodeRef) throw new Error('Expected a node storyboard route')
  const { unmount } = render(
    <AppRuntimeContext.Provider value={runtime}>
      <InteractiveStoryboardView nodeRef={route.nodeRef} />
    </AppRuntimeContext.Provider>,
  )

  expect(screen.getByRole('heading', { name: '开门' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '上一场' })).toBeNull()
  expect(screen.queryByRole('button', { name: '下一场' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '新增镜头' }))

  const shots = runtime.session.getShotsByScene(departure)
  expect(shots).toMatchObject([{ episodeId: INTERACTIVE_SCRIPT_ID }])
  expect(runtime.session.getShotsByScene(arrival)).toEqual([])
  unmount()

  const restored = createDramaSession(runtime.session.exportSnapshot())
  render(
    <AppRuntimeContext.Provider value={{ ...runtime, session: restored }}>
      <InteractiveStoryboardView nodeRef={route.nodeRef} />
    </AppRuntimeContext.Provider>,
  )
  expect(screen.getByTestId(`canvas-card-${shots[0]!.id}`)).toBeVisible()
})

test('reads the latest screenplay for the linked node', async () => {
  const { runtime, arrival, departure, requestedDepartureRef } = makeStoryboardFixture()
  const { session, entityStore } = runtime
  appendBlocks(session, entityStore, { sceneId: arrival, blocks: [{ type: 'action', text: '另一场的正文' }] })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <InteractiveStoryboardView nodeRef={requestedDepartureRef} />
    </AppRuntimeContext.Provider>,
  )
  act(() => {
    appendBlocks(session, entityStore, { sceneId: departure, blocks: [{ type: 'action', text: '渡轮离岸。' }] })
  })
  fireEvent.click(screen.getByRole('button', { name: '本场剧本' }))

  const reader = await screen.findByRole('region', { name: '本场剧本' })
  expect(within(reader).getByText('渡轮离岸。')).toBeVisible()
  expect(within(reader).queryByText('另一场的正文')).toBeNull()
})

test('returns to a moved node in its current flow and updates its name', () => {
  const { runtime, warehouseFlowId, requestedDepartureRef } = makeStoryboardFixture((project) => {
    const [node] = project.flows[1]!.nodes.splice(0)
    project.flows[0]!.nodes.push(node!)
  })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <InteractiveStoryboardView nodeRef={requestedDepartureRef} />
    </AppRuntimeContext.Provider>,
  )

  act(() => {
    runtime.session.updateInteractiveNode(
      { flowId: warehouseFlowId, nodeId: requestedDepartureRef.nodeId },
      { name: '登船' },
    )
  })
  expect(screen.getByRole('heading', { name: '登船' })).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }))
  expect(location.hash).toBe(
    `#/dramas/dreamloom/script?flow=${warehouseFlowId}&node=${requestedDepartureRef.nodeId}`,
  )
})

test('reorders the current scene’s shots independently of other nodes', async () => {
  const { runtime, arrival, departure, requestedDepartureRef } = makeStoryboardFixture()
  for (const [id, sceneId, order] of [
    ['shot_arrival', arrival, 0],
    ['shot_departure_1', departure, 0],
    ['shot_departure_2', departure, 1],
  ] as const) {
    runtime.session.upsertShot({ id, sceneId, order, episodeId: INTERACTIVE_SCRIPT_ID, description: '', createdAt: 1 })
  }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <InteractiveStoryboardView nodeRef={requestedDepartureRef} />
    </AppRuntimeContext.Provider>,
  )

  expect(screen.queryByRole('button', { name: '镜头顺序' })).not.toBeInTheDocument()
  fireEvent.contextMenu(screen.getByTestId('canvas-card-shot_departure_2'))
  const menu = within(await screen.findByRole('menu', { name: '镜头 2' }))
  expect(menu.getByRole('menuitem', { name: '后移一位' })).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(menu.getByRole('menuitem', { name: '前移一位' }))

  expect(runtime.session.getShotsByScene(departure).map((shot) => shot.id))
    .toEqual(['shot_departure_2', 'shot_departure_1'])
  expect(runtime.session.getShotsByScene(arrival).map((shot) => shot.id)).toEqual(['shot_arrival'])
})

test('a stale scene cannot fall back to another node’s canvas', () => {
  const { runtime, requestedDepartureRef } = makeStoryboardFixture((project) => {
    project.flows[1]!.nodes[0]!.sceneId = 'missing'
  })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <InteractiveStoryboardView nodeRef={requestedDepartureRef} />
    </AppRuntimeContext.Provider>,
  )

  expect(screen.queryByRole('button', { name: '新增镜头' })).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }))
  expect(location.hash).toBe(
    `#/dramas/dreamloom/script?flow=${requestedDepartureRef.flowId}&node=${requestedDepartureRef.nodeId}`,
  )
})
