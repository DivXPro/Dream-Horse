import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import {
  appendBlocks,
  createHttpDramaStore,
  createInitialDramaSession,
  createMemoryEntityStore,
  INTERACTIVE_SCRIPT_ID,
  isInteractiveSceneNode,
  restoreDrama,
  snapshotRowFromSession,
} from '@dreamloom/script-core'
import type {
  DramaSession,
  InteractiveEdge,
  InteractiveFlow,
  InteractiveNodePatch,
  InteractiveNode,
  NodeRef,
  ProductionRoll,
} from '@dreamloom/script-core'

async function createDrama(request: APIRequestContext, name: string) {
  const response = await request.post('/api/dramas', {
    data: { name, medium: 'interactive', primaryLanguage: 'zh-CN' },
  })
  expect(response.ok()).toBe(true)
  const { id } = await response.json() as { id: string }
  return id
}

async function editConnection(page: Page, edge: Locator) {
  await edge.click({ button: 'right' })
  await page.getByRole('menu', { name: '连线操作' }).getByRole('menuitem', { name: '编辑连线' }).click()
}

async function saveGraph(
  request: APIRequestContext,
  baseURL: string | undefined,
  name: string,
  flowName: string,
  build: (session: DramaSession) => void,
) {
  const dramaId = await createDrama(request, name)
  const session = createInitialDramaSession({ dramaId, medium: 'interactive', title: flowName })
  build(session)
  const store = createHttpDramaStore(new URL('/api', baseURL).href, dramaId)
  await store.writeSnapshot(snapshotRowFromSession(session))
  return { dramaId, store, session }
}

async function uploadProductionVideo(
  request: APIRequestContext,
  dramaId: string,
  color: keyof typeof videoClips,
): Promise<string> {
  const response = await request.post(`/api/dramas/${dramaId}/assets?type=production_video`, {
    multipart: { file: videoFile(color) },
  })
  expect(response.ok()).toBe(true)
  const { assetId } = await response.json() as { assetId: string }
  return assetId
}

function selectSceneRollVideo(session: DramaSession, node: InteractiveNode, assetId: string) {
  const scene = session.getScene(node.sceneId)
  if (!scene) throw new Error(`Missing scene ${node.sceneId}`)
  const existing = session.getProductionRollsByScene(node.sceneId)
  const now = Date.now()
  session.upsertProductionRoll({
    id: `proll_${node.id}` as ProductionRoll['id'],
    episodeId: scene.episodeId,
    sceneId: node.sceneId,
    order: (existing.at(-1)?.order ?? -1) + 1,
    name: `${node.name}成片`,
    videoSelectedAssetId: assetId,
    videoNodes: [{ id: `pvideo_${node.id}`, name: `${node.name}成片`, assetId, createdAt: now }],
    createdAt: now,
  })
}

function addNode(
  session: DramaSession,
  flow: InteractiveFlow,
  name: string,
  text: string,
  properties?: InteractiveNodePatch,
) {
  const index = session.getInteractiveProject()?.flows.find(({ id }) => id === flow.id)?.nodes.length ?? 0
  const node = session.addInteractiveNode(flow.id, { name, x: 80 + index % 3 * 260, y: 120 + Math.floor(index / 3) * 140 })
  const result = appendBlocks(session, createMemoryEntityStore(), { sceneId: node.sceneId, blocks: [{ type: 'action', text }] })
  if (!result.ok) throw new Error(`Could not write screenplay for ${name}`)
  session.updateInteractiveNode({ flowId: flow.id, nodeId: node.id }, {
    media: undefined, interactionTemplate: undefined, choiceWindow: undefined, ...properties,
  })
  return node
}

const ref = (flow: InteractiveFlow, node: InteractiveNode): NodeRef => ({ flowId: flow.id, nodeId: node.id })

function addEdge(
  session: DramaSession,
  from: NodeRef,
  to: NodeRef,
  label: string,
  order: number,
  edge: Partial<InteractiveEdge> = {},
) {
  session.upsertInteractiveEdge({
    id: `edge_${from.nodeId}_${to.nodeId}_${order}`,
    from,
    to,
    kind: 'choice',
    label,
    order,
    ...edge,
  })
}

function seedFerry(session: DramaSession) {
  const warehouse = session.getInteractiveProject()!.flows[0]!
  const crossing = session.addInteractiveFlow('渡河')
  const keyEffect = { variableId: 'has_key', operation: 'set', value: true } as const
  const passwordEffect = { variableId: 'has_password', operation: 'set', value: true } as const
  const investigation = addNode(session, warehouse, '调查', '林萧站在旧仓库里。', {
    choiceStyle: 'cards', prompt: '在仓库做什么？',
  })
  const desk = addNode(session, warehouse, '搜办公桌', '她在抽屉里找到一把钥匙。', { effects: [keyEffect] })
  const camera = addNode(session, warehouse, '看监控', '她倒回监控录像。', {
    effects: [{ variableId: 'replays', operation: 'add', value: 1 }],
  })
  const blurry = addNode(session, warehouse, '第一次回看', '画面太暗，数字看不清。')
  const password = addNode(session, warehouse, '第二次回看', '她终于看清了侧门密码。', { effects: [passwordEffect] })
  const sideDoor = addNode(session, crossing, '走侧门', '侧门通向码头。', { choiceStyle: 'subtitle' })
  const arrive = addNode(session, crossing, '抵达对岸', '渡轮靠岸，林萧走上石阶。', { ending: '抵达对岸' })
  const miss = addNode(session, crossing, '错过渡轮', '最后一班渡轮已经离港。', { ending: '错过渡轮' })

  const investigationRef = ref(warehouse, investigation)
  const sideDoorRef = ref(crossing, sideDoor)
  session.setInteractiveEntry(investigationRef)
  session.upsertInteractiveVariable(null, { id: 'has_key', name: '有钥匙', type: 'boolean', initial: false })
  session.upsertInteractiveVariable(null, { id: 'has_password', name: '知道侧门密码', type: 'boolean', initial: false })
  session.upsertInteractiveVariable(warehouse.id, {
    id: 'replays', name: '监控回看次数', type: 'integer', initial: 0,
  })

  addEdge(session, investigationRef, ref(warehouse, desk), '搜办公桌', 0)
  addEdge(session, investigationRef, ref(warehouse, camera), '看监控', 1)
  addEdge(session, investigationRef, sideDoorRef, '走侧门', 2, {
    rule: {
      mode: 'any',
      checks: [
        { variableId: 'has_key', operator: 'eq', value: true },
        { variableId: 'has_password', operator: 'eq', value: true },
      ],
    },
  })
  addEdge(session, ref(warehouse, desk), investigationRef, '返回调查', 0, { kind: 'continue' })
  addEdge(session, ref(warehouse, camera), ref(warehouse, password), '看清密码', 0, {
    kind: 'continue', rule: { mode: 'all', checks: [{ variableId: 'replays', operator: 'gte', value: 2 }] },
  })
  addEdge(session, ref(warehouse, camera), ref(warehouse, blurry), '继续回看', 1, { kind: 'continue' })
  addEdge(session, ref(warehouse, blurry), investigationRef, '返回调查', 0, { kind: 'continue' })
  addEdge(session, ref(warehouse, password), investigationRef, '返回调查', 0, { kind: 'continue' })
  addEdge(session, sideDoorRef, ref(crossing, arrive), '登船', 0)
  addEdge(session, sideDoorRef, ref(crossing, miss), '转身离开', 1)
}

function seedVideos(session: DramaSession, setId: string) {
  const flow = session.getInteractiveProject()!.flows[0]!
  const crossing = session.addInteractiveFlow('渡河')
  const first = addNode(session, flow, '同名视频节点', '第一段成片。', {
    media: { kind: 'video' },
  })
  const decision = addNode(session, flow, '码头等候', '林萧在码头等候。')
  const second = addNode(session, crossing, '同名视频节点', '第二段成片。', {
    media: { kind: 'video' },
  })
  const ending = addNode(session, crossing, '抵达对岸', '渡轮靠岸。', { ending: '抵达对岸' })
  for (const block of session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)) {
    if (block.type === 'sceneHeading' && (block.sceneId === first.sceneId || block.sceneId === second.sceneId)) {
      session.replaceSceneHeading({ ...block, setId, timeOfDay: '夜' })
    }
  }
  session.setInteractiveEntry(ref(flow, first))
  addEdge(session, ref(flow, first), ref(flow, decision), '继续', 0, { kind: 'continue' })
  addEdge(session, ref(flow, decision), ref(crossing, second), '登船', 0)
  addEdge(session, ref(crossing, second), ref(crossing, ending), '继续', 0, { kind: 'continue' })
  return [{ node: first, flow }, { node: second, flow: crossing }] as const
}

const videoClips = {
  steelblue: 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJkEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggJO7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECk1AAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhBPeQ1XgkLCBELqBEJqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMi42NjYwMDAwMDAAH0O2dUDg54EAo7qBAACA8AIAnQEqEAAQAABHCIWFiIWEiAICAnWqA/gD+AINTRgA/u6mP/7xnnQXN/Yu/93mwBhL/hAAo5WBAU0AsQEABRCsABgAGFgv9AAIAACjlYECmwCxAQAFEKwAGAAYWC/0AAgAAKOVgQPoALEBAAUQrAAYABhYL/QACAAAo5WBBTUAsQEABRCsABgAGFgv9AAIAACjlYEGgwCxAQAFEKwAGAAYWC/0AAgAAKOVgQfQALEBAAUQrAAYABhYL/QACAAAo5WBCR0AsQEABRAQFGAAYWC/0AAgAAAcU7trkbuPs4EAt4r3gQHxggFo8IED',
  darkorange: 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJnEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggJR7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECk1AAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhBPeQ1XgkLCBELqBEJqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMi42NjYwMDAwMDAAH0O2dUDj54EAo72BAACA8AIAnQEqEAAQAABHCIWFiIWEiAICAnWqA/gD+gINTRgA/vdGr/+b7uL8dH/5vw/+7CnunGf/7rAAo5WBAU0AsQEABRCsABgAGFgv9AAIAACjlYECmwCxAQAFEKwAGAAYWC/0AAgAAKOVgQPoALEBAAUQrAAYABhYL/QACAAAo5WBBTUAsQEABRCsABgAGFgv9AAIAACjlYEGgwCxAQAFEKwAGAAYWC/0AAgAAKOVgQfQALEBAAUQrAAYABhYL/QACAAAo5WBCR0AsQEABRAQFGAAYWC/0AAgAAAcU7trkbuPs4EAt4r3gQHxggFo8IED',
}

function videoFile(color: keyof typeof videoClips) {
  return {
    name: `${color}.webm`,
    mimeType: 'video/webm',
    buffer: Buffer.from(videoClips[color], 'base64'),
  }
}

async function renameSelectedNode(page: Page, name: string) {
  const input = page.getByRole('textbox', { name: '节点名称' })
  await input.fill(name)
  await input.press('Enter')
  await expect(page.getByRole('complementary', { name: '节点属性' }).getByRole('heading', { name })).toBeVisible()
}

async function writeNodeScript(page: Page, text: string, undo = false) {
  await page.getByRole('button', { name: '编辑剧本' }).click()
  const dialog = page.getByRole('dialog')
  const editor = dialog.locator('.ProseMirror[contenteditable="true"]')
  await expect(editor).toBeVisible()
  await expect(editor.locator('[data-block-type="scene-heading"]')).toHaveCount(1)
  const action = editor.locator('[data-block-type="action"]')
  await expect(action).toHaveCount(1)
  await action.click()
  if (undo) {
    await page.keyboard.insertText('这一行应该撤销。')
    await expect(action).toContainText('这一行应该撤销。')
    await page.keyboard.press('ControlOrMeta+z')
    await expect(action).not.toContainText('这一行应该撤销。')
  }
  await page.keyboard.insertText(text)
  await expect(action).toContainText(text)
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)
}

test('keeps the aspect ratio selected at creation through reload and video playback', async ({ page, request }) => {
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto('/#/dramas')
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  const create = page.getByRole('dialog')
  await create.getByLabel('项目名称').fill('竖屏互动影片')
  await create.getByRole('button', { name: '互动影游', exact: true }).click()
  const ratios = create.getByRole('group', { name: '影片画幅' })
  await expect(ratios.getByRole('button', { name: /16:9/ })).toHaveAttribute('aria-pressed', 'true')
  await ratios.getByRole('button', { name: /9:16/ }).click()
  await create.getByRole('button', { name: '下一步', exact: true }).click()
  await create.getByRole('button', { name: '创建并进入', exact: true }).click()
  await expect(page).toHaveURL(/#\/dramas\/[^/]+\/script$/)
  await expect(page.getByTestId('interactive-project-view')).toBeVisible()
  await expect(page.getByText('影片画幅', { exact: true })).toHaveCount(0)

  const dramaId = page.url().match(/#\/dramas\/([^/]+)\/script$/)![1]!
  const store = createHttpDramaStore(new URL('/api', page.url()).href, dramaId)
  const session = await restoreDrama(store, dramaId)
  const project = session.getInteractiveProject()!
  expect(project.aspectRatio).toBe('9:16')
  const assetId = await uploadProductionVideo(request, dramaId, 'steelblue')
  const flow = project.flows[0]!
  const opening = addNode(session, flow, '竖屏开场', '她走进渡轮。', { media: { kind: 'video', assetId } })
  session.setInteractiveEntry(ref(flow, opening))
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.reload()
  await page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /竖屏开场/ }).click()
  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: 'Play' }).click()
  const stage = page.locator('.wrangler-stage')
  await expect(stage).toBeVisible()
  await expect(stage).toHaveAttribute('data-aspect-ratio', '9:16')
})

test('creates an interactive project, scopes screenplay nodes, connects a route and plays it after reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto('/#/dramas')
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  const create = page.getByRole('dialog')
  await create.getByLabel('项目名称').fill('临时互动影游')
  await create.getByRole('button', { name: '互动影游', exact: true }).click()
  await create.getByRole('button', { name: '下一步', exact: true }).click()
  await create.getByRole('button', { name: '创建并进入', exact: true }).click()

  await expect(page).toHaveURL(/#\/dramas\/[^/]+\/script$/)
  const dramaId = page.url().match(/#\/dramas\/([^/]+)\/script$/)![1]!
  await expect(page.getByTestId('interactive-project-view')).toBeVisible()
  await page.getByRole('button', { name: '新增第一个节点' }).click()
  await renameSelectedNode(page, '开场')
  const component = page.getByRole('region', { name: '交互组件' })
  await expect(component.getByText('标准选择', { exact: true })).toBeVisible()
  await expect(component.getByRole('spinbutton', { name: '出现时间（秒）' })).toHaveValue('1')
  const playback = page.getByRole('region', { name: '播放素材' })
  await expect(playback.getByText('播放类型', { exact: true })).toHaveCount(0)
  const emptyVideo = playback.getByRole('button', { name: '选择视频' })
  await expect(emptyVideo).toContainText('从本项目制片或媒体集选择')
  await emptyVideo.click()
  await page.getByRole('dialog', { name: '选择视频' }).getByRole('button', { name: '取消' }).click()
  await writeNodeScript(page, '林萧推开门，雨声涌进来。', true)

  const canvas = page.getByRole('application', { name: '剧情流程图' })
  const canvasMenu = page.getByRole('menu', { name: '画布操作' })
  await canvas.locator('.react-flow__pane').click({ button: 'right', position: { x: 24, y: 24 } })
  await canvasMenu.getByRole('menuitem', { name: '新增场次节点' }).click()
  await renameSelectedNode(page, '结尾')
  await expect(emptyVideo).toBeVisible()
  await writeNodeScript(page, '她走进渡轮的灯光里。')

  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: '新增节点' }).click()
  await renameSelectedNode(page, '待删除')
  const scenes = page.getByRole('navigation', { name: '场次节点' })
  const nodeMenu = page.getByRole('menu', { name: '节点操作' })
  const temporary = scenes.getByRole('button', { name: /待删除/ })
  await expect(temporary).toBeVisible()
  await temporary.click({ button: 'right' })
  await nodeMenu.getByRole('menuitem', { name: '删除节点' }).click()
  const deleteConfirm = page.getByRole('dialog')
  await expect(deleteConfirm.getByRole('heading', { name: '确认删除这个节点？' })).toBeVisible()
  await expect(deleteConfirm).toContainText('待删除')
  await deleteConfirm.getByRole('button', { name: '取消' }).click()
  await expect(deleteConfirm).toHaveCount(0)
  await expect(temporary).toBeVisible()
  await temporary.click({ button: 'right' })
  await nodeMenu.getByRole('menuitem', { name: '删除节点' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '删除节点' }).click()
  await expect(temporary).toHaveCount(0)

  const opening = scenes.getByRole('button', { name: /开场/ })
  await expect(opening.locator('.dl-hover-scroll')).toBeVisible()
  const openingCard = page.getByRole('group', { name: '开场', exact: true })
  await opening.click()
  await expect(openingCard).toBeVisible()
  await openingCard.press('Shift+F10')
  await expect(nodeMenu.getByRole('menuitem', { name: '从这里试播' })).toBeVisible()
  await nodeMenu.getByRole('menuitem', { name: '设为项目起点' }).click()
  await expect(nodeMenu).toHaveCount(0)
  await expect(opening.getByLabel('项目起点')).toBeVisible()
  await expect(opening).toHaveAttribute('aria-current', 'true')

  const store = createHttpDramaStore(new URL('/api', page.url()).href, dramaId)
  await expect.poll(async () => {
    const saved = await restoreDrama(store, dramaId)
    return saved.getInteractiveProject()?.flows[0]?.nodes.map(({ name }) => name)
  }).toEqual(['开场', '结尾'])
  const legacySession = await restoreDrama(store, dramaId)
  const legacyFlow = legacySession.getInteractiveProject()!.flows[0]!
  const beforeLegacyEdit = legacySession.getVersionBytes()
  for (const node of legacyFlow.nodes.filter(isInteractiveSceneNode)) {
    legacySession.updateInteractiveNode(ref(legacyFlow, node), { media: undefined })
  }
  await store.appendUpdates(dramaId, [{
    dramaId, sequence: (await store.maxSequence(dramaId)) + 1,
    bytes: legacySession.exportUpdateFrom(beforeLegacyEdit), createdAt: Date.now(),
  }])
  await page.reload()

  await opening.click()
  await page.getByRole('button', { name: '添加连线' }).click()
  await page.getByRole('combobox', { name: '目标节点' }).click()
  await page.getByRole('option', { name: /结尾/ }).click()
  await page.getByRole('dialog', { name: '添加连线' }).getByRole('button', { name: '保存', exact: true }).click()
  const routeDialog = page.getByRole('dialog', { name: '连线属性' })
  await expect(routeDialog).toHaveCount(0)
  const addedEdge = page.locator('.react-flow').getByRole('button', { name: '选项', exact: true })
  await addedEdge.click()
  await expect(routeDialog).toHaveCount(0)
  await editConnection(page, addedEdge)
  const routeName = routeDialog.getByRole('textbox', { name: '连线名称' })
  await routeName.fill('走向结尾')
  await routeName.press('Enter')
  await routeDialog.getByRole('button', { name: '保存', exact: true }).click()

  await expect.poll(async () => {
    const saved = await restoreDrama(store, dramaId)
    const project = saved.getInteractiveProject()
    return {
      names: project?.flows[0]?.nodes.map(({ name }) => name),
      entry: project?.flows[0]?.nodes.find(({ id }) => id === project.entry?.nodeId)?.name,
      routes: project?.flows[0]?.edges.map(({ label }) => label),
      text: saved.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID).filter(({ type }) => type === 'action').map(({ text }) => text).sort(),
    }
  }).toEqual({ names: ['开场', '结尾'], entry: '开场', routes: ['走向结尾'], text: ['她走进渡轮的灯光里。', '林萧推开门，雨声涌进来。'] })
  const beforeReload = page.url()
  await page.reload()
  await expect(page.getByTestId('interactive-project-view')).toBeVisible()
  await expect(scenes.getByRole('button', { name: /开场/ })).toBeVisible()
  await expect(scenes.getByRole('button', { name: /结尾/ })).toBeVisible()
  await expect(page).toHaveURL(beforeReload)
  await expect(scenes.getByRole('button', { name: /开场/ })).toHaveAttribute('aria-current', 'true')
  const zoom = page.getByRole('group', { name: '画布缩放', exact: true })
  const zoomValue = zoom.getByRole('button', { name: /画布缩放 ·/ })
  const previousZoom = await zoomValue.getAttribute('aria-label')
  await zoom.getByRole('button', { name: '缩小', exact: true }).click()
  await expect(zoomValue).not.toHaveAttribute('aria-label', previousZoom!)
  await scenes.getByRole('button', { name: /结尾/ }).click()
  await expect(page.getByRole('complementary', { name: '节点属性' }).getByRole('heading', { name: '来向' })).toHaveCount(0)

  await scenes.getByRole('button', { name: /开场/ }).click()
  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: 'Play' }).click()
  const play = page.getByRole('complementary', { name: 'Play' })
  await expect(play.getByText('林萧推开门，雨声涌进来。')).toBeVisible()
  await play.getByRole('group', { name: '可选行动' }).getByRole('button', { name: '走向结尾' }).click()
  await expect(play.getByText('她走进渡轮的灯光里。')).toBeVisible()
  await expect(play.getByRole('status')).toHaveText('播放结束')
  await expect(play.getByRole('alert')).toHaveCount(0)

  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: '结束 Play' }).click()
  const edgeHitArea = page.locator('.react-flow__edge-interaction')
  await expect(edgeHitArea).toHaveCount(1)
  const edgePoint = await edgeHitArea.evaluate((path: SVGPathElement) => {
    const { x, y } = path.getPointAtLength(path.getTotalLength() / 4).matrixTransform(path.getScreenCTM()!)
    return { x, y }
  })
  await page.mouse.click(edgePoint.x, edgePoint.y, { button: 'right' })
  await page.getByRole('menu', { name: '连线操作' }).getByRole('menuitem', { name: '删除连线' }).click()
  await expect(edgeHitArea).toHaveCount(0)
  await expect.poll(async () => (await restoreDrama(store, dramaId)).getInteractiveProject()?.flows[0]?.edges).toEqual([])
})

test('edits and restores the same project outline from different flows', async ({ page, request, baseURL }) => {
  const { dramaId, store } = await saveGraph(request, baseURL, '末班渡轮 · 大纲', '旧仓库', (session) => {
    session.addInteractiveFlow('渡口')
  })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const tabs = page.getByTestId('script-subnav')
  const flows = page.getByRole('navigation', { name: '剧情流程' })
  const warehouse = flows.getByRole('button', { name: '旧仓库', exact: true })
  const pier = flows.getByRole('button', { name: '渡口', exact: true })
  const outline = page.getByRole('textbox', { name: '全剧大纲' })
  const title = page.getByTestId('outline-document-title')
  const story = '林萧在仓库找到钥匙，赶在渡轮离岸前抵达渡口。'

  await tabs.getByRole('tab', { name: '大纲' }).click()
  await expect(title).toHaveText('末班渡轮 · 大纲')
  await expect(flows).toHaveCount(0)
  await outline.fill(story)
  await expect.poll(async () => {
    const saved = await restoreDrama(store, dramaId)
    return saved.getInteractiveProject()?.outline
  }).toBe(story)

  await page.reload()
  await expect(outline).toHaveText(story)
  await tabs.getByRole('tab', { name: '剧本' }).click()
  await expect(warehouse).toHaveAttribute('aria-current', 'page')
  await pier.click()
  await tabs.getByRole('tab', { name: '大纲' }).click()
  await expect(outline).toHaveText(story)
  await tabs.getByRole('tab', { name: '分镜' }).click()
  await expect(pier).toHaveAttribute('aria-current', 'page')
  await tabs.getByRole('tab', { name: '大纲' }).click()
  await expect(title).toHaveText('末班渡轮 · 大纲')
  await expect(outline).toHaveText(story)
})

test('fans out close parallel routes and keeps return arcs outside their cards', async ({ page, request, baseURL }) => {
  const { dramaId, session } = await saveGraph(request, baseURL, '返场路线', '夜班渡轮', (draft) => {
    const flow = draft.getInteractiveProject()!.flows[0]!
    const gate = ref(flow, draft.addInteractiveNode(flow.id, { name: '入口', x: 80, y: 180 }))
    const deck = ref(flow, draft.addInteractiveNode(flow.id, { name: '甲板', x: 300, y: 180 }))
    const cabin = ref(flow, draft.addInteractiveNode(flow.id, { name: '船舱', x: 300, y: 360 }))
    addEdge(draft, gate, deck, '从舷梯上船', 0)
    addEdge(draft, gate, deck, '从侧门上船', 1)
    addEdge(draft, deck, gate, '返回入口', 0)
    addEdge(draft, deck, deck, '再看一遍', 1)
    addEdge(draft, deck, cabin, '探索船舱', 2)
  })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)

  function routePath(label: string) {
    const edge = session.getInteractiveProject()!.flows[0]!.edges.find((route) => route.label === label)!
    return page.locator(`.react-flow__edge[data-id="${edge.id}"] .react-flow__edge-path`)
  }

  async function sampleRoute(label: string) {
    return routePath(label).evaluate((element: SVGPathElement) => {
      const length = element.getTotalLength()
      return Array.from({ length: 101 }, (_, index) => {
        const { x, y } = element.getPointAtLength(length * index / 100)
        return { x, y }
      })
    })
  }

  async function expectSeparatedRoutes() {
    const upperBranch = await sampleRoute('从舷梯上船')
    const lowerBranch = await sampleRoute('从侧门上船')
    expect(upperBranch.every((point, index) => index === 0 || point.x >= upperBranch[index - 1]!.x)).toBe(true)
    expect(lowerBranch.every((point, index) => index === 0 || point.x >= lowerBranch[index - 1]!.x)).toBe(true)
    expect(lowerBranch[50]!.y - upperBranch[50]!.y).toBeGreaterThan(24)

    for (const [label, direction] of [['返回入口', -1], ['再看一遍', 1]] as const) {
      const points = await sampleRoute(label)
      const start = points[0]!
      const end = points.at(-1)!
      const betweenHandles = points.slice(1, -1).filter(({ x }) => x < start.x - 1 && x > end.x + 1)
      expect(betweenHandles.length).toBeGreaterThan(0)
      expect(Math.min(...betweenHandles.map(({ y }) => direction * (y - start.y)))).toBeGreaterThan(54)
    }

    const verticalRoute = await sampleRoute('探索船舱')
    expect(verticalRoute[50]!.y).toBeGreaterThan(verticalRoute[0]!.y + 54)
    expect(verticalRoute[50]!.y).toBeLessThan(verticalRoute.at(-1)!.y - 54)
  }

  await expectSeparatedRoutes()
  const pane = page.getByRole('application', { name: '剧情流程图' }).locator('.react-flow__pane')
  const styleMenu = page.getByRole('menu', { name: '画布操作' }).getByRole('menuitem', { name: '连线样式' })
  const openStyleMenu = async () => {
    await pane.click({ button: 'right', position: { x: 24, y: 24 } })
    await styleMenu.hover()
  }
  const curved = page.getByRole('menuitemradio', { name: '曲线', exact: true })
  const rounded = page.getByRole('menuitemradio', { name: '小圆角折线', exact: true })
  const curvedPath = await routePath('从舷梯上船').getAttribute('d')
  await openStyleMenu()
  await expect(curved).toBeChecked()
  await rounded.click()
  for (const label of ['从舷梯上船', '从侧门上船', '返回入口', '再看一遍', '探索船舱']) {
    await expect(routePath(label)).toHaveAttribute('d', /\bL\b.*\bQ\b/)
  }
  await expectSeparatedRoutes()

  await editConnection(page, page.getByRole('button', { name: '返回入口', exact: true }))
  await expect(page.getByRole('textbox', { name: '连线名称' })).toHaveValue('返回入口')
  await page.getByRole('dialog', { name: '连线属性' }).getByRole('button', { name: '取消' }).click()

  await openStyleMenu()
  await expect(rounded).toBeChecked()
  await curved.click()
  await expect(routePath('从舷梯上船')).toHaveAttribute('d', curvedPath!)
})

test('box-selects and moves nodes, and persists the border color chosen in the node menu', async ({ page, request, baseURL }) => {
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  const { dramaId, store } = await saveGraph(request, baseURL, '画布工具', '第一幕', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    session.addInteractiveNode(flow.id, { name: '开场', x: 80, y: 120 })
    session.addInteractiveNode(flow.id, { name: '结尾', x: 340, y: 120 })
  })
  await page.goto(`/#/dramas/${dramaId}/script`)
  const canvas = page.getByRole('application', { name: '剧情流程图' })
  const opening = canvas.getByRole('group', { name: '开场', exact: true })
  const ending = canvas.getByRole('group', { name: '结尾', exact: true })
  await expect(opening).toBeVisible()
  await expect(page.getByRole('button', { name: /画布缩放 · 100%/ })).toBeVisible()
  const pane = canvas.locator('.react-flow__pane')
  expect(await pane.evaluate((element) => element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2,
  })))).toBe(false)
  const paneMenu = page.getByTestId('interactive-pane-context-menu')
  await expect(paneMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(paneMenu).toBeHidden()

  const start = (await opening.boundingBox())!
  const end = (await ending.boundingBox())!
  await page.mouse.move(start.x - 14, start.y - 14)
  await page.mouse.down()
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2, { steps: 4 })
  await expect(opening).toHaveClass(/selected/)
  await expect(page.getByTestId('interactive-project-view')).toHaveAttribute('data-inspector', 'closed')
  await page.mouse.move(end.x + end.width + 14, end.y + end.height + 14, { steps: 10 })
  await expect(ending).toHaveClass(/selected/)
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2, { steps: 5 })
  await expect(ending).not.toHaveClass(/selected/)
  await page.mouse.up()
  await expect(page.getByRole('complementary', { name: '节点属性' })).toBeVisible()
  await pane.click({ position: { x: 24, y: 24 } })
  await expect(page.getByTestId('interactive-project-view')).toHaveAttribute('data-inspector', 'closed')

  await page.mouse.move(start.x - 14, start.y - 14)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width + 14, end.y + end.height + 14, { steps: 10 })
  await page.mouse.up()
  await expect(canvas.locator('.react-flow__node.selected')).toHaveCount(2)
  const drag = canvas.locator('.react-flow__nodesselection-rect')
  const bounds = (await drag.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width / 2 + 32, bounds.y + bounds.height / 2 + 48, { steps: 8 })
  await page.mouse.up()
  await expect(canvas.locator('.react-flow__node.selected')).toHaveCount(2)
  await expect.poll(async () => {
    const saved = await restoreDrama(store, dramaId)
    const [first, second] = saved.getInteractiveProject()!.flows[0]!.nodes
    return first && second
      && first.x > 90 && first.y > 130
      && Math.abs(second.x - first.x - 260) < 0.01
      && Math.abs(second.y - first.y) < 0.01
  }).toBe(true)

  await page.mouse.click(start.x - 14, start.y - 14)
  await expect(canvas.locator('.react-flow__node.selected')).toHaveCount(0)
  await opening.click()
  await ending.click({ modifiers: ['ControlOrMeta'] })
  await expect(canvas.locator('.react-flow__node.selected')).toHaveCount(2)
  await ending.click({ modifiers: ['ControlOrMeta'] })
  await expect(canvas.locator('.react-flow__node.selected')).toHaveCount(1)

  const border = opening.locator('.dl-flow-card')
  const menu = page.getByRole('menu', { name: '节点操作' })
  const colorTrigger = menu.getByRole('menuitem', { name: '颜色', exact: true })
  const colors = page.getByRole('menu', { name: '颜色', exact: true })
  const defaultColor = colors.getByRole('menuitemradio', { name: '默认' })
  const blue = colors.getByRole('menuitemradio', { name: '蓝色' })
  await opening.click({ button: 'right' })
  await colorTrigger.hover({ timeout: 5000 })
  await expect(defaultColor).toHaveAttribute('aria-checked', 'true')
  await expect(colors.getByRole('menuitemradio')).toHaveText([
    '红色', '棕色', '绿色', '紫色', '黄色', '蓝色', '灰色', '橙色', '白色', '黑色', '默认',
  ])
  await blue.click()
  await expect(menu).toBeHidden()
  await opening.click()
  await expect(border).toHaveCSS('border-top-color', 'rgb(14, 165, 233)')
  await expect.poll(async () => {
    const saved = await restoreDrama(store, dramaId)
    return saved.getInteractiveProject()?.flows[0]?.nodes[0]?.borderColor
  }).toBe('#0ea5e9')
  await page.reload()
  await opening.click()
  await expect(border).toHaveCSS('border-top-color', 'rgb(14, 165, 233)')
  await opening.click({ button: 'right' })
  await colorTrigger.press('ArrowRight')
  await expect(blue).toHaveAttribute('aria-checked', 'true')
  await defaultColor.click()
  await expect(border).not.toHaveCSS('border-top-color', 'rgb(14, 165, 233)')
  await opening.click({ button: 'right' })
  await colorTrigger.click()
  await expect(defaultColor).toHaveAttribute('aria-checked', 'true')
})

test('restores the chosen node border color on selection', async ({ page, request, baseURL }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dreamloom-language', 'zh-CN')
    localStorage.setItem('theme', 'system')
  })
  const { dramaId } = await saveGraph(request, baseURL, '节点描边', '第一幕', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    addNode(session, flow, '蓝色节点', '开场。', { borderColor: '#0ea5e9' })
    addNode(session, flow, '白色节点', '场景继续。', { borderColor: '#ffffff' })
    addNode(session, flow, '黑色节点', '天黑了。', { borderColor: '#18181b' })
    addNode(session, flow, '灰色节点', '天亮了。', { borderColor: '#71717a' })
    addNode(session, flow, '默认节点', '结束。')
  })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`/#/dramas/${dramaId}/script`)
  const canvas = page.getByRole('application', { name: '剧情流程图' })
  const blueNode = canvas.getByRole('group', { name: '蓝色节点' })
  const blueCard = blueNode.locator('.dl-flow-card')
  const whiteNode = canvas.getByRole('group', { name: '白色节点' })
  const whiteCard = whiteNode.locator('.dl-flow-card')

  async function expectSingleBorder(card: typeof blueCard) {
    await expect(card).toHaveCSS('outline-style', 'none')
    await expect.poll(() => card.evaluate((element) => {
      const style = getComputedStyle(element)
      return style.borderTopWidth === '1px'
        && style.boxShadow.startsWith(`${style.borderTopColor} 0px 0px 0px 1px,`)
    })).toBe(true)
  }

  function readBorderColor(card: typeof blueCard) {
    return card.evaluate((element) => {
      const sample = document.createElement('canvas')
      sample.width = sample.height = 1
      const sampleContext = sample.getContext('2d')!
      sampleContext.fillStyle = getComputedStyle(element).borderTopColor
      sampleContext.fillRect(0, 0, 1, 1)
      return Array.from(sampleContext.getImageData(0, 0, 1, 1).data.slice(0, 3))
    })
  }

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    const mutedBlue = await readBorderColor(blueCard)
    expect(mutedBlue[2]!).toBeGreaterThan(mutedBlue[0]!)
    expect(Math.max(...mutedBlue) - Math.min(...mutedBlue)).toBeLessThan(233 - 14)
    const mutedWhite = await readBorderColor(whiteCard)
    expect(Math.max(...mutedWhite) - Math.min(...mutedWhite)).toBeLessThanOrEqual(1)
    expect(mutedWhite[0]!).toBeGreaterThan(100)
    expect(mutedWhite[0]!).toBeLessThan(220)

    await blueNode.click()
    await expectSingleBorder(blueCard)
    await expect(blueCard).toHaveCSS('border-top-color', 'rgb(14, 165, 233)')
    await whiteNode.click()
    await expectSingleBorder(whiteCard)
    await expect(whiteCard).toHaveCSS('border-top-color', 'rgb(255, 255, 255)')
    await expect.poll(() => readBorderColor(blueCard)).toEqual(mutedBlue)
    await expect(blueCard).not.toHaveCSS('box-shadow', / 0px 0px 0px 1px,/)

    const defaultNode = canvas.getByRole('group', { name: '默认节点' })
    await defaultNode.click()
    await expectSingleBorder(defaultNode.locator('.dl-flow-card'))
    await expect.poll(() => readBorderColor(whiteCard)).toEqual(mutedWhite)

    for (const [name, color] of [['黑色节点', 'rgb(24, 24, 27)'], ['灰色节点', 'rgb(113, 113, 122)']] as const) {
      const node = canvas.getByRole('group', { name })
      await node.click()
      const card = node.locator('.dl-flow-card')
      await expectSingleBorder(card)
      await expect(card).toHaveCSS('border-top-color', color)
    }
  }
})

test('plays the Ferry loop, reveals conditional routes from variables and visits both endings across flows', async ({ page, request, baseURL }) => {
  const { dramaId, store } = await saveGraph(request, baseURL, '末班渡轮', '旧仓库', seedFerry)
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  await expect(page.getByTestId('interactive-project-view')).toBeVisible()
  const toolbar = page.getByRole('toolbar', { name: '剧情流程' })
  const choices = page.getByRole('group', { name: '可选行动' })
  const play = page.getByRole('complementary', { name: 'Play' })
  const trail = play.getByRole('list', { name: '已访问场次' })
  const local = play.locator('dl[aria-label="当前流程 · 旧仓库"]')
  const globals = play.locator('dl[aria-label="项目全局"]')
  const variable = (list: typeof local, name: string) => list.getByText(name, { exact: true }).locator('..').locator('dd')

  const pane = page.getByRole('application', { name: '剧情流程图' }).locator('.react-flow__pane')
  await pane.click({ button: 'right', position: { x: 24, y: 24 } })
  const canvasMenu = page.getByRole('menu', { name: '画布操作' })
  await canvasMenu.getByRole('menuitem', { name: '新增跳转节点' }).hover()
  const jumpMenu = page.getByRole('menu', { name: '新增跳转节点' })
  await expect(jumpMenu.getByRole('menuitem', { name: '渡河 · 抵达对岸' })).toBeVisible()
  await jumpMenu.getByRole('menuitem', { name: '渡河 · 走侧门' }).click()
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  await expect(inspector.getByRole('heading', { name: '跳转节点' })).toBeVisible()
  await inspector.getByRole('button', { name: '打开目标节点' }).click()
  await expect(inspector.getByRole('heading', { name: '走侧门' })).toBeVisible()
  const flowNav = page.getByRole('navigation', { name: '剧情流程' })
  const warehouse = flowNav.getByRole('button', { name: '旧仓库', exact: true })
  await warehouse.click()
  const sceneNav = page.getByRole('navigation', { name: '场次节点' })
  await sceneNav.getByRole('button', { name: /调查/ }).click()
  await editConnection(page, inspector.getByRole('button', { name: '走侧门' }))
  const routeDialog = page.getByRole('dialog', { name: '连线属性' })
  await routeDialog.getByRole('combobox', { name: '目标节点' }).click()
  await page.getByRole('option', { name: /走侧门 · 跳转节点/ }).click()
  await routeDialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(async () => {
    const source = (await restoreDrama(store, dramaId)).getInteractiveProject()?.flows[0]
    return source?.edges.find(({ label }) => label === '走侧门')?.to.nodeId === source?.nodes.find(({ jumpTarget }) => jumpTarget)?.id
  }).toBe(true)
  await warehouse.click()
  await toolbar.getByRole('button', { name: 'Play' }).click()
  const trial = page.getByRole('dialog', { name: '选择试播节点' })
  await trial.getByRole('combobox', { name: '目标节点' }).click()
  await page.getByRole('option', { name: /调查/ }).click()
  await trial.getByRole('button', { name: '开始试播' }).click()
  await expect(choices).toHaveAttribute('data-choice-style', 'cards')
  await expect(choices.getByRole('button', { name: '走侧门' })).toHaveCount(0)
  await choices.getByRole('button', { name: '看监控' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['调查', '看监控', '第一次回看', '调查'])
  await expect(variable(local, '监控回看次数')).toHaveText('1')
  await expect(variable(globals, '知道侧门密码')).toHaveText('否')
  await expect(choices.getByRole('button', { name: '走侧门' })).toHaveCount(0)
  await choices.getByRole('button', { name: '看监控' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['调查', '看监控', '第一次回看', '调查', '看监控', '第二次回看', '调查'])
  await expect(variable(local, '监控回看次数')).toHaveText('2')
  await expect(variable(globals, '知道侧门密码')).toHaveText('是')
  await expect(variable(globals, '有钥匙')).toHaveText('否')
  await expect(choices.getByRole('button', { name: '走侧门' })).toBeVisible()
  await choices.getByRole('button', { name: '走侧门' }).click()
  await expect(choices).toHaveAttribute('data-choice-style', 'subtitle')
  await expect(page.getByRole('navigation', { name: '剧情流程' })
    .getByRole('button', { name: '渡河' })).toHaveAttribute('aria-current', 'page')
  await choices.getByRole('button', { name: '转身离开' }).click()
  await expect(play.getByRole('status')).toContainText('结局 · 错过渡轮')

  await play.getByRole('button', { name: '重新开始' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['调查'])
  await expect(variable(local, '监控回看次数')).toHaveText('0')
  await expect(variable(globals, '知道侧门密码')).toHaveText('否')
  await choices.getByRole('button', { name: '搜办公桌' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['调查', '搜办公桌', '调查'])
  await expect(variable(globals, '有钥匙')).toHaveText('是')
  await expect(choices.getByRole('button', { name: '走侧门' })).toBeVisible()
  await choices.getByRole('button', { name: '走侧门' }).click()
  await choices.getByRole('button', { name: '登船' }).click()
  await expect(play.getByRole('heading', { name: '抵达对岸' })).toBeVisible()
  await expect(play.getByRole('status')).toContainText('结局 · 抵达对岸')
  await expect(page.getByRole('navigation', { name: '剧情流程' })
    .getByRole('button', { name: '渡河' })).toHaveAttribute('aria-current', 'page')

  const project = (await restoreDrama(store, dramaId)).getInteractiveProject()!
  const crossing = project.flows.find(({ name }) => name === '渡河')!
  const sideDoor = crossing.nodes.find(({ name }) => name === '走侧门')!
  await toolbar.getByRole('button', { name: '结束 Play' }).click()
  await page.goto(`/#/dramas/${dramaId}/script?${new URLSearchParams({ flow: crossing.id, node: sideDoor.id, trial: '1' })}`)
  await expect(trail.getByRole('heading')).toHaveText(['走侧门'])
  await expect(variable(globals, '有钥匙')).toHaveText('否')
  await toolbar.getByRole('button', { name: '结束 Play' }).click()
  await expect(play).toHaveCount(0)
  expect(new URL(page.url()).hash).not.toContain('trial=')
  expect((await restoreDrama(store, dramaId)).getInteractiveProject()?.entry).toEqual(project.entry)
})

test('keeps the selected scene text visible in the node properties preview', async ({ page, request, baseURL }) => {
  const { dramaId } = await saveGraph(request, baseURL, '末班渡轮 · 剧本预览', '旧仓库', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    const node = session.addInteractiveNode(flow.id, { name: '调查', x: 80, y: 120 })
    expect(appendBlocks(session, createMemoryEntityStore(), {
      sceneId: node.sceneId,
      reuseEmptyOpening: true,
      blocks: [{ type: 'action', text: '林萧站在旧仓库里。' }],
    }).ok).toBe(true)
    session.addInteractiveNode(flow.id, { name: '空白场次', x: 340, y: 120 })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const nodes = page.getByRole('navigation', { name: '场次节点' })
  const sceneContent = page.getByRole('complementary', { name: '节点属性' }).getByRole('region', { name: '场次内容' })
  await nodes.getByRole('button', { name: /空白场次/ }).click()
  await expect(sceneContent).toContainText('点击编写剧本正文。')
  await nodes.getByRole('button', { name: /调查/ }).click()

  const excerpt = sceneContent.locator('[data-block-type="action"]').filter({ hasText: '林萧站在旧仓库里。' })
  await expect(excerpt).toHaveCount(1)
  const previewBox = (await sceneContent.getByRole('button', { name: '编辑剧本' }).boundingBox())!
  const excerptBox = await excerpt.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const { left, right, top, bottom } = range.getBoundingClientRect()
    return { left, right, top, bottom }
  })
  expect(excerptBox.left).toBeGreaterThanOrEqual(previewBox.x)
  expect(excerptBox.right).toBeLessThanOrEqual(previewBox.x + previewBox.width)
  expect(excerptBox.top).toBeGreaterThanOrEqual(previewBox.y)
  expect(excerptBox.bottom).toBeLessThanOrEqual(previewBox.y + previewBox.height)
})

test('edits a node screenplay beside Agent and switches panes on narrow screens', async ({ page, request, baseURL }) => {
  const { dramaId, session } = await saveGraph(request, baseURL, '末班渡轮 · 剧本弹窗', '旧仓库', seedFerry)
  const warehouse = session.getInteractiveProject()!.flows[0]!
  const investigation = warehouse.nodes.find(({ name }) => name === '调查')!
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.route('**/agent/providers', (route) => route.fulfill({
    json: { providers: [{ id: 'mock', capabilities: { models: ['test-model', 'test-model-alt'], toolCalling: true } }], defaultProvider: 'mock' },
  }))
  await page.route('**/agent/chat', (route) => route.fulfill({
    headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
    body: [
      { type: 'start', messageId: 'node-script-reply' },
      { type: 'text-start', id: 'reply' },
      { type: 'text-delta', id: 'reply', delta: '已读到当前场次。' },
      { type: 'text-end', id: 'reply' },
      { type: 'finish', finishReason: 'stop' },
    ].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(''),
  }))
  await page.goto(`/#/dramas/${dramaId}/script`)

  await page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /调查/ }).click()
  await page.getByRole('button', { name: '编辑剧本' }).click()
  const dialog = page.getByRole('dialog')
  const paper = dialog.getByTestId('dl-paper')
  await expect(paper).toBeVisible()

  const paperBox = await paper.boundingBox()
  const dialogBox = await dialog.boundingBox()
  expect(paperBox!.height).toBeGreaterThan(dialogBox!.height - 120)
  await expect(dialog).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  const editor = dialog.locator('.dl-script-editor')
  const scriptPane = editor.locator('..')
  const surface = scriptPane.locator('..')
  const scriptTools = dialog.getByRole('group', { name: '剧本工具' })
  const cornerRadius = '22px'
  await expect(surface).toHaveCSS('border-top-right-radius', cornerRadius)
  await expect(surface).toHaveCSS('border-top-left-radius', cornerRadius)
  const hollywood = scriptTools.getByRole('button', { name: '好莱坞' })
  const asian = scriptTools.getByRole('button', { name: '亚洲' })
  expect((await asian.boundingBox())!.x).toBeGreaterThanOrEqual(paperBox!.x + paperBox!.width - 1)
  await expect(hollywood).toHaveAttribute('aria-pressed', 'true')
  await asian.click()
  await expect(asian).toHaveAttribute('aria-pressed', 'true')
  await expect(editor).toHaveClass(/dl-format-asian/)

  const action = dialog.locator('[data-block-type="action"]').first()
  await action.hover()
  const handle = page.locator('.dl-block-drag-handle[data-visible="true"]')
  await expect(handle).toBeVisible()
  await handle.click()
  const formatMenu = page.getByRole('menuitem', { name: '更改块类型' })
  await formatMenu.hover()
  await formatMenu.click()
  await expect(page.getByRole('menuitemradio', { name: '场次' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByRole('menuitemradio', { name: '动作' })).toBeEnabled()
  await page.keyboard.press('Escape')

  const openAgent = scriptTools.getByRole('button', { name: 'Agent', exact: true })
  await expect(dialog.getByTestId('pi-panel')).toBeHidden()
  const drawer = dialog.locator('.dl-node-agent-drawer')
  await expect(drawer).toHaveCSS('width', '0px')
  expect(await drawer.evaluate((element) => getComputedStyle(element).transitionProperty)).not.toContain('width')
  const closedTransform = await drawer.locator('aside').evaluate((element) => getComputedStyle(element).transform)
  expect(closedTransform).not.toBe('none')
  const closedOffset = await drawer.evaluate((element) => {
    const aside = element.querySelector('aside')!.getBoundingClientRect()
    return aside.left - element.getBoundingClientRect().left
  })
  expect(closedOffset).toBeCloseTo(0, 0)
  await page.route('**/script/rewrite', (route) => route.fulfill({ contentType: 'text/plain', body: '他' }))
  await action.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await dialog.getByTestId('dl-selection-action-rewrite').click()
  await dialog.getByTestId('dl-selection-menu-custom').click()
  await dialog.getByTestId('dl-selection-custom-prompt').fill('用代词指代人物')
  await dialog.getByTestId('dl-selection-custom-submit').click()
  await expect(dialog.getByTestId('dl-rewrite-apply')).toBeVisible()
  await expect(dialog.locator('.dl-diff-insert')).toHaveText('他')
  await expect(openAgent).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Escape')
  await expect(dialog.getByTestId('dl-rewrite-gate')).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('林萧站在旧仓库里。', { exact: true })).toBeVisible()

  await openAgent.click()
  const panel = dialog.getByTestId('pi-panel')
  const models = panel.getByRole('combobox', { name: '选择模型' })
  await models.click()
  await page.getByRole('option', { name: 'test-model-alt', exact: true }).click()
  await expect(models).toContainText('test-model-alt')
  await models.click()
  await page.getByRole('option', { name: 'test-model', exact: true }).click()
  const composer = panel.getByRole('textbox')
  await composer.fill('这个场次的对话草稿')
  const agentPane = dialog.getByRole('complementary', { name: 'Agent' })
  expect(await agentPane.evaluate((element) => getComputedStyle(element).transitionProperty)).toContain('transform')
  const scriptBox = (await scriptPane.boundingBox())!
  const agentBox = (await agentPane.boundingBox())!
  const toolsBox = (await scriptTools.boundingBox())!
  expect((await dialog.boundingBox())!.width).toBeGreaterThan(dialogBox!.width)
  expect(agentBox.x).toBeCloseTo(scriptBox.x + scriptBox.width, 0)
  await expect(surface).toHaveCSS('border-top-right-radius', cornerRadius)
  await expect(scriptPane).toHaveCSS('border-top-right-radius', '0px')
  await expect(agentPane).toHaveCSS('border-top-left-radius', '0px')
  expect(await drawer.evaluate((element) => getComputedStyle(element, '::after').borderLeftWidth)).toBe('1px')
  expect(toolsBox.x).toBeGreaterThanOrEqual(agentBox.x + agentBox.width - 1)

  await openAgent.click()
  await expect(drawer).toHaveCSS('width', '0px')
  await expect(panel).toBeHidden()
  await expect(surface).toHaveCSS('border-top-right-radius', cornerRadius)
  await openAgent.click()
  await expect(composer).toHaveValue('这个场次的对话草稿')

  await action.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await expect(scriptTools.getByRole('button', { name: '选区交给 Agent' })).toHaveCount(0)
  const selectionBar = dialog.getByRole('toolbar', { name: '选中文字的操作' })
  await expect(selectionBar).toBeVisible()
  const selectionBox = (await selectionBar.boundingBox())!
  const actionBox = (await action.boundingBox())!
  expect(selectionBox.y).toBeLessThan(actionBox.y)
  expect(selectionBox.x + selectionBox.width).toBeGreaterThan(actionBox.x)
  await selectionBar.getByTestId('dl-selection-action-sendToAgent').click()
  await expect(panel.getByTestId('dl-selection-card')).toContainText('林萧站在旧仓库里')

  await page.setViewportSize({ width: 900, height: 760 })
  const scriptTab = dialog.getByRole('tab', { name: '剧本', exact: true })
  const agentTab = dialog.getByRole('tab', { name: 'Agent', exact: true })
  await expect(agentTab).toHaveAttribute('aria-selected', 'true')
  await expect(editor).toBeHidden()
  await scriptTab.click()
  await expect(editor).toBeVisible()
  await expect(panel).toBeHidden()
  await agentTab.click()
  await expect(composer).toHaveValue('这个场次的对话草稿')
  await panel.getByRole('button', { name: '在剧本中选中' }).click()
  await expect(scriptTab).toHaveAttribute('aria-selected', 'true')
  await expect(editor.locator('.ProseMirror')).toBeFocused()
  await agentTab.click()

  await panel.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(panel).toBeHidden()
  await expect(openAgent).toBeFocused()
  await openAgent.click()
  await expect(composer).toHaveValue('这个场次的对话草稿')
  const [sent] = await Promise.all([
    page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/agent/chat'), { timeout: 10_000 }),
    panel.getByRole('button', { name: '发送', exact: true }).click(),
  ])
  const body = sent.postDataJSON()
  await expect(panel.getByText('已读到当前场次。')).toBeVisible()
  expect(body.context).toContain(
    `当前流程「旧仓库」(flowId=${warehouse.id})，当前节点「调查」(nodeId=${investigation.id}, sceneId=${investigation.sceneId})`,
  )
  expect(body.messages[0].parts).toEqual(expect.arrayContaining([
    expect.objectContaining({
      type: 'data-selection',
      data: expect.objectContaining({ preview: '林萧站在旧仓库里。', anchors: [expect.objectContaining({ from: 0, to: 9 })] }),
    }),
  ]))
  await composer.fill('继续写这一幕')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)
  const floatingPanel = page.getByTestId('pi-panel')
  await expect(floatingPanel).toHaveCSS('border-top-right-radius', cornerRadius)
  await expect(floatingPanel.getByRole('textbox')).toHaveValue('继续写这一幕')
  await expect(floatingPanel.getByText('已读到当前场次。')).toBeVisible()
})

test('keeps two same-name video nodes’ storyboard shots on their stable scene IDs and resumes Play from the video', async ({ page, request, baseURL }) => {
  test.setTimeout(60_000)
  const title = '末班渡轮 · 视频验收'
  const dramaId = await createDrama(request, title)
  const setId = `set_${dramaId}_warehouse`
  const setResponse = await request.put(`/api/dramas/${dramaId}/sets/${setId}`, {
    data: { id: setId, name: '旧仓库', createdAt: 0 },
  })
  expect(setResponse.ok()).toBe(true)
  const session = createInitialDramaSession({ dramaId, medium: 'interactive', title: '旧仓库' })
  const [first, second] = seedVideos(session, setId)
  const store = createHttpDramaStore(new URL('/api', baseURL).href, dramaId)
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  const scriptLink = (target: typeof first | typeof second) =>
    `#/dramas/${dramaId}/script?${new URLSearchParams({ flow: target.flow.id, node: target.node.id })}`
  const toolbar = page.getByRole('toolbar', { name: '剧情流程' })
  const play = page.getByRole('complementary', { name: 'Play' })
  const choices = play.getByRole('group', { name: '可选行动' })
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  const snapshots = () => restoreDrama(store, dramaId)
  await page.goto(`/${scriptLink(first)}`)
  await toolbar.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '当前节点还没有绑定视频。' })).toBeVisible()
  await expect(choices).toHaveCount(0)
  await toolbar.getByRole('button', { name: '结束 Play' }).click()

  const assetIds: string[] = []
  for (const { target, color, descriptions } of [
    { target: first, color: 'steelblue', descriptions: ['仓门近景', '林萧入内'] },
    { target: second, color: 'darkorange', descriptions: ['渡轮全景'] },
  ] as const) {
    const { node } = target
    await page.goto(`/${scriptLink(target)}`)
    const assetId = await uploadProductionVideo(request, dramaId, color)
    assetIds.push(assetId)
    selectSceneRollVideo(session, node, assetId)
    await store.writeSnapshot(snapshotRowFromSession(session))
    await page.reload()
    await expect(inspector.getByRole('region', { name: '视频来源' })).toContainText('已选定成片')
    await expect.poll(async () => (await snapshots()).getProductionRollsByScene(node.sceneId)
      .find((roll) => roll.videoSelectedAssetId === assetId)?.videoSelectedAssetId).toBe(assetId)

    if (target === first) {
      await page.getByRole('tab', { name: '分镜' }).click()
    } else {
      await page.getByTestId('interactive-node-card').filter({ hasText: '同名视频节点' }).click({ button: 'right' })
      await page.getByRole('menu', { name: '节点操作' }).getByRole('menuitem', { name: '打开分镜' }).click()
    }
    await expect(page).toHaveURL(new URL(`/${scriptLink(target).replace('/script?', '/storyboard?')}`, baseURL).href)
    const canvas = page.getByTestId('storyboard-canvas')
    await expect(canvas.getByRole('heading', { name: '同名视频节点' })).toBeVisible()
    const editors = canvas.locator('.shot-description-editor[contenteditable="true"]')
    for (const [index, description] of descriptions.entries()) {
      await canvas.getByRole('button', { name: '新增镜头' }).click()
      const editor = editors.nth(index)
      await editor.fill(description)
      await editor.press('Enter')
      await expect.poll(async () => (await snapshots()).getShotsByScene(node.sceneId).map(({ description }) => description))
        .toEqual(descriptions.slice(0, index + 1))
    }
    const expected = descriptions.length > 1 ? [...descriptions].reverse() : [...descriptions]
    if (descriptions.length > 1) {
      await canvas.getByText('SHOT 02', { exact: true }).click({ button: 'right' })
      const menu = page.getByRole('menu')
      await expect(menu.getByRole('menuitem', { name: '后移一位' })).toBeDisabled()
      await menu.getByRole('menuitem', { name: '前移一位' }).click()
      await expect.poll(async () => (await snapshots()).getShotsByScene(node.sceneId).map(({ description }) => description))
        .toEqual(expected)
    }
    await page.reload()
    await expect(editors).toHaveText(expected)
    await page.getByRole('tab', { name: '分镜板' }).click()
    await expect(page.getByTestId(`scene-strip-${node.sceneId}`)).toBeVisible()
    await expect(page.getByTestId('storyboard-view').locator('[data-testid^="scene-strip-"]')).toHaveCount(1)
    if (target === first) {
      const shot = page.getByTestId(`scene-strip-${node.sceneId}`).locator('[data-testid^="shot-card-"]').first()
      await shot.hover()
      await shot.getByRole('button', { name: '更多' }).click()
      const menu = page.getByRole('menu')
      const remove = menu.getByRole('menuitem', { name: '删除卡片' })
      await expect(menu.getByRole('menuitem').last()).toHaveText('删除卡片')
      await expect(menu.getByRole('separator')).toHaveCount(0)
      const normalColor = await remove.evaluate((item) => getComputedStyle(item).color)
      await remove.hover()
      const hoverColor = await remove.evaluate((item) => getComputedStyle(item).getPropertyValue('--destructive').trim())
      expect(hoverColor).not.toBe(normalColor)
      await expect(remove).toHaveCSS('color', hoverColor)
      await expect(remove.locator('svg')).toHaveCSS('color', hoverColor)
      await page.keyboard.press('Escape')
      await shot.click({ button: 'right' })
      await expect(menu.getByRole('menuitem').last()).toHaveText('删除卡片')
      await expect(menu.getByRole('separator')).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
    await page.getByRole('tab', { name: '镜头表' }).click()
    await page.reload()
    const table = page.getByTestId('shot-table')
    await expect(table).toBeVisible()
    await table.getByRole('row').filter({ hasText: expected[0]! }).click()
    await expect(editors).toHaveText(expected)
    await page.getByRole('tab', { name: '剧本' }).click()
    await expect(inspector.getByRole('heading', { name: '同名视频节点' })).toBeVisible()
    await expect(page).toHaveURL(new URL(`/${scriptLink(target)}`, baseURL).href)
    await expect(inspector.getByRole('region', { name: '视频来源' })).toContainText('已选定成片')
  }

  expect(new Set(assetIds).size).toBe(2)
  const restored = await snapshots()
  expect(restored.getShotsByScene(first.node.sceneId).map(({ description }) => description)).toEqual(['林萧入内', '仓门近景'])
  expect(restored.getShotsByScene(second.node.sceneId).map(({ description }) => description)).toEqual(['渡轮全景'])

  await page.getByRole('tab', { name: '分镜' }).click()
  const flows = page.getByRole('navigation', { name: '剧情流程' })
  const shotEditors = page.getByTestId('storyboard-canvas').locator('.shot-description-editor[contenteditable="true"]')
  await flows.getByRole('button', { name: '旧仓库', exact: true }).click()
  await expect(shotEditors).toHaveText(['林萧入内', '仓门近景'])
  await flows.getByRole('button', { name: '渡河', exact: true }).click()
  await expect(shotEditors).toHaveText(['渡轮全景'])
  await page.getByRole('tab', { name: '剧本' }).click()
  await expect(page).toHaveURL(new URL(`/${scriptLink(second)}`, baseURL).href)

  await page.goto(`/${scriptLink(first)}`)
  await toolbar.getByRole('button', { name: 'Play' }).click()
  const stage = page.getByRole('region', { name: '同名视频节点' })
  const video = stage.locator('video')
  const trail = play.getByRole('list', { name: '已访问场次' })
  await expect(video).toHaveAttribute('src', new RegExp(`/assets/${assetIds[0]}$`))
  await expect(trail.getByText('等待视频播放结束')).toBeVisible()
  await expect(choices).toHaveCount(0)
  await expect(choices.getByRole('button', { name: '登船' })).toBeVisible({ timeout: 15_000 })
  await expect(trail.getByRole('heading')).toHaveText(['同名视频节点', '码头等候'])
  await expect(choices).toHaveAttribute('data-choice-style', 'list')
  await choices.getByRole('button', { name: '登船' }).click()
  await expect(video).toHaveAttribute('src', new RegExp(`/assets/${assetIds[1]}$`))
  await expect(page.getByRole('navigation', { name: '剧情流程' })
    .getByRole('button', { name: '渡河' })).toHaveAttribute('aria-current', 'page')
  await expect(play.getByRole('status').filter({ hasText: '结局 · 抵达对岸' })).toBeVisible({ timeout: 15_000 })
  await expect(trail.getByRole('heading')).toHaveText(['同名视频节点', '码头等候', '同名视频节点', '抵达对岸'])
})

test('aligns the writing and storyboard sidebars with the project switcher at each breakpoint', async ({ page, request, baseURL }) => {
  const { dramaId } = await saveGraph(request, baseURL, '末班渡轮 · 栏宽验收', '旧仓库', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    addNode(session, flow, '仓库入口', '她推开仓库门。', { media: { kind: 'video' } })
  })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const title = page.getByTestId('workspace-project-switcher')
  const sidebar = page.getByRole('complementary', { name: '剧情流程', exact: true })
  await expect(title).toBeVisible()
  await expect(sidebar).toBeVisible()

  for (const width of [1400, 1100, 900, 700]) {
    await page.setViewportSize({ width, height: 900 })
    for (const tab of ['剧本', '分镜']) {
      const trigger = sidebar.getByRole('tab', { name: tab, exact: true })
      if (await trigger.getAttribute('aria-selected') !== 'true') await trigger.click()
      await expect(trigger).toHaveAttribute('aria-selected', 'true')
      await expect.poll(async () => {
        const [titleBox, sidebarBox] = await Promise.all([title.boundingBox(), sidebar.boundingBox()])
        if (!titleBox || !sidebarBox) return null
        return [sidebarBox.x - titleBox.x, sidebarBox.width - titleBox.width]
      }).toEqual([0, 0])
    }
  }
})

test('uses explicitly selected production and library videos after reloading and in Play', async ({ page, request, baseURL }) => {
  const { dramaId, session, store } = await saveGraph(request, baseURL, '视频来源验收', '走廊', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    const opening = addNode(session, flow, '开场片段', '她沿走廊前行。', { media: { kind: 'video' } })
    addNode(session, flow, '候选片段', '备用成片。', { media: { kind: 'video' } })
    session.setInteractiveEntry(ref(flow, opening))
  })
  const [opening, alternative] = session.getInteractiveProject()!.flows[0]!.nodes.filter(isInteractiveSceneNode)
  const ownVideo = await uploadProductionVideo(request, dramaId, 'steelblue')
  const alternateVideo = await uploadProductionVideo(request, dramaId, 'darkorange')
  const sourceDramaId = await createDrama(request, '媒体集来源')
  const libraryVideo = await uploadProductionVideo(request, sourceDramaId, 'steelblue')
  const collected = await request.post(`/api/dramas/${sourceDramaId}/media-library`, {
    data: { title: '巡夜成片', members: [{ assetId: libraryVideo }] },
  })
  expect(collected.status()).toBe(201)
  selectSceneRollVideo(session, opening!, ownVideo)
  const alternateRoll = session.addProductionRoll(alternative!.sceneId, { name: '候选片段成片' })!
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.route((url) => url.pathname.endsWith(`/dramas/${dramaId}/video-gen/roll-previews`)
    && url.searchParams.get('include') === 'history', (route) => route.fulfill({ json: { previews: [{
      rollId: alternateRoll.id, jobId: 'previous-take', videoAssetId: alternateVideo, lastFrameAssetId: null, createdAt: 1,
    }] } }))
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const scene = page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /开场片段/ })
  await scene.click()
  const media = page.getByRole('region', { name: '播放素材' })
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  await expect(inspector.getByRole('heading', { level: 3 })).toHaveText(['剧情连线', '交互组件', '变量'])
  await media.getByRole('button', { name: '选择视频' }).click()
  const picker = page.getByRole('dialog', { name: '选择视频' })
  await picker.getByRole('searchbox', { name: '搜索视频' }).fill('候选片段')
  await picker.getByRole('button', { name: '候选片段成片 · V1' }).click()
  await picker.getByRole('button', { name: '使用此视频' }).click()
  await expect.poll(async () => {
    const saved = (await restoreDrama(store, dramaId)).getInteractiveProject()
    return saved?.flows[0]?.nodes.find(({ id }) => id === opening!.id)?.media?.selectedVideo?.assetId
  }).toBe(alternateVideo)
  await page.reload()
  await scene.click()
  await expect(media.locator('video')).toHaveAttribute('src', new RegExp(alternateVideo))
  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('region', { name: '开场片段' }).locator('video')).toHaveAttribute('src', new RegExp(alternateVideo))
  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: '结束 Play' }).click()

  await media.getByRole('button', { name: '更换视频' }).click()
  await picker.getByRole('button', { name: '媒体集', exact: true }).click()
  await picker.getByRole('button', { name: /巡夜成片/ }).click()
  await picker.getByRole('button', { name: '使用此视频' }).click()
  await expect.poll(async () => {
    const saved = (await restoreDrama(store, dramaId)).getInteractiveProject()
    return saved?.flows[0]?.nodes.find(({ id }) => id === opening!.id)?.media?.selectedVideo
  }).toMatchObject({ assetId: libraryVideo, dramaId: sourceDramaId })
  const removed = await request.delete('/api/media-library/entries', {
    data: { entryIds: [(await collected.json()).id] },
  })
  expect(removed.status()).toBe(200)
  expect(await removed.json()).toEqual({ removed: 1, deleted: 0, retained: 1, failed: 0 })
  await page.reload()
  await scene.click()
  await expect(media.locator('video')).toHaveAttribute('src', new RegExp(sourceDramaId + '/assets/' + libraryVideo))
  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('region', { name: '开场片段' }).locator('video')).toHaveAttribute('src', new RegExp(sourceDramaId + '/assets/' + libraryVideo))
  const play = page.getByRole('complementary', { name: 'Play' })
  await expect(play.getByRole('status')).toHaveText('播放结束', { timeout: 8000 })
  await expect(play.getByRole('alert')).toHaveCount(0)
})

test('configures in-video choices, commits at video end and starts a fresh trial at the shared hallway', async ({ page, request, baseURL }) => {
  const { dramaId, store, session } = await saveGraph(request, baseURL, '末班渡轮 · 视频选择验收', '旧仓库', (session) => {
    const warehouse = session.getInteractiveProject()!.flows[0]!
    const opening = ref(warehouse, addNode(session, warehouse, '仓库入口', '林萧发现一把钥匙。', { media: { kind: 'video' } }))
    const hallway = ref(warehouse, addNode(session, warehouse, '共用走廊', '她沿走廊来到储物柜前。', { media: { kind: 'video' } }))
    const locker = ref(warehouse, addNode(session, warehouse, '柜中船票', '她找到一张船票。', { ending: '找到船票' }))
    const exit = ref(warehouse, addNode(session, warehouse, '离开仓库', '她推门离开。', { ending: '空手离开' }))
    session.setInteractiveEntry(opening)
    session.upsertInteractiveVariable(null, { id: 'key', name: '有钥匙', type: 'boolean', initial: false })
    addEdge(session, opening, hallway, '拿钥匙', 0, {
      effects: [{ variableId: 'key', operation: 'set', value: true }],
    })
    addEdge(session, opening, hallway, '空手离开仓库', 1)
    addEdge(session, hallway, locker, '打开储物柜', 0, {
      rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: true }] },
    })
    addEdge(session, hallway, exit, '继续走', 1)
  })

  for (const [name, clip] of [['共用走廊', 'darkorange'], ['仓库入口', 'steelblue']] as const) {
    const project = session.getInteractiveProject()!
    const node = project.flows.flatMap(({ nodes }) => nodes).filter(isInteractiveSceneNode).find((candidate) => candidate.name === name)
    if (!node) throw new Error(`Missing node ${name}`)
    selectSceneRollVideo(session, node, await uploadProductionVideo(request, dramaId, clip))
  }
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const nodes = page.getByRole('navigation', { name: '场次节点' })
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  await nodes.getByRole('button', { name: /仓库入口/ }).click()
  await inspector.getByRole('button', { name: '选择组件' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '标准选择', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '交互组件' })
  const time = settings.getByRole('spinbutton', { name: '出现时间（秒）' })
  await time.fill('0.75')
  await time.press('Enter')
  await settings.getByRole('combobox', { name: '没有可用选项时' }).click()
  await page.getByRole('option', { name: /共用走廊/ }).click()
  await settings.getByRole('button', { name: '保存', exact: true }).click()

  const graph = async () => (await restoreDrama(store, dramaId)).getInteractiveProject()!
  await expect.poll(async () => {
    const restored = await restoreDrama(store, dramaId)
    const project = restored.getInteractiveProject()!
    const flow = project.flows[0]!
    return {
      window: flow.nodes.find(({ name }) => name === '仓库入口')?.choiceWindow,
      defaults: flow.edges.filter(({ kind, rule }) => kind === 'continue' && !rule)
        .map(({ to }) => flow.nodes.find(({ id }) => id === to.nodeId)?.name),
      videos: flow.nodes.filter(({ sceneId }) =>
        restored.getProductionRollsByScene(sceneId).some(({ videoSelectedAssetId }) => videoSelectedAssetId)).length,
    }
  }).toEqual({ window: { openAtMs: 750 }, defaults: ['共用走廊'], videos: 2 })
  await page.reload()
  await expect(inspector.getByRole('spinbutton', { name: '出现时间（秒）' })).toHaveValue('0.75')

  const toolbar = page.getByRole('toolbar', { name: '剧情流程' })
  const play = page.getByRole('complementary', { name: 'Play' })
  const trail = play.getByRole('list', { name: '已访问场次' })
  const keyValue = play.getByText('有钥匙', { exact: true }).locator('..').locator('dd')
  const locker = play.getByRole('button', { name: '打开储物柜' })
  const stage = page.getByRole('region', { name: '仓库入口' })
  const stageVideo = stage.locator('video')
  const inVideoChoice = stage.getByRole('button', { name: '拿钥匙' })

  await toolbar.getByRole('button', { name: 'Play' }).click()
  await stageVideo.evaluate(async (video: HTMLVideoElement) => {
    if (!video.readyState) await new Promise<void>((resolve) => video.addEventListener('loadedmetadata', () => resolve(), { once: true }))
    video.pause()
    video.currentTime = 0.1
  })
  await expect(inVideoChoice).toHaveCount(0)
  await stageVideo.evaluate((video: HTMLVideoElement) => { video.currentTime = 1.25 })
  await inVideoChoice.click()
  await expect(stage.getByRole('status')).toHaveText('已选择 · 拿钥匙')
  await expect(keyValue).toHaveText('否')
  await expect(trail.getByRole('heading')).toHaveText(['仓库入口'])
  await stageVideo.evaluate((video: HTMLVideoElement) => video.play())
  await expect(trail.getByRole('heading')).toHaveText(['仓库入口', '共用走廊'])
  await expect(keyValue).toHaveText('是')
  await expect(locker).toBeVisible()
  await locker.click()
  await expect(play.getByRole('status')).toContainText('找到船票')

  await play.getByRole('button', { name: '重新开始' }).click()
  await expect(stageVideo).toHaveJSProperty('ended', true)
  await expect(inVideoChoice).toBeVisible()
  await expect(trail.getByRole('heading')).toHaveText(['仓库入口'])
  await stage.getByRole('button', { name: '空手离开仓库' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['仓库入口', '共用走廊'])
  await expect(play.getByRole('button', { name: '继续走' })).toBeVisible()
  await expect(locker).toHaveCount(0)
  await expect(keyValue).toHaveText('否')
  await toolbar.getByRole('button', { name: '结束 Play' }).click()

  await nodes.getByRole('button', { name: /共用走廊/ }).click({ button: 'right' })
  await page.getByRole('menu', { name: '节点操作' }).getByRole('menuitem', { name: '从这里试播' }).click()
  await expect(play.getByText('本轮从所选节点开始，变量使用初值。')).toBeVisible()
  await expect(trail.getByRole('heading')).toHaveText(['共用走廊'])
  await expect(play.getByRole('button', { name: '继续走' })).toBeVisible()
  await expect(locker).toHaveCount(0)
  await play.getByRole('button', { name: '重新开始' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['共用走廊'])
  await expect(play.getByRole('button', { name: '继续走' })).toBeVisible()
  const saved = await graph()
  expect(saved.entry?.nodeId).toBe(saved.flows[0]?.nodes.find(({ name }) => name === '仓库入口')?.id)
  await toolbar.getByRole('button', { name: '结束 Play' }).click()
  await expect(play).toHaveCount(0)
  await nodes.getByRole('button', { name: /仓库入口/ }).click()
  await toolbar.getByRole('button', { name: 'Play' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['仓库入口'])
  await expect(keyValue).toHaveText('否')
})

test('edits a saved timed variable action and applies it once during Play', async ({ page, request, baseURL }) => {
  const { dramaId, store, session } = await saveGraph(request, baseURL, '末班渡轮 · 片中动作验收', '旧仓库', (session) => {
    const warehouse = session.getInteractiveProject()!.flows[0]!
    const pickup = ref(warehouse, addNode(session, warehouse, '拾取钥匙', '林萧看见一把钥匙。', {
      media: { kind: 'video' }, interactionTemplate: 'action',
      action: { id: 'pick-up', label: '拾取', openAtMs: 0, effects: [] },
    }))
    const exit = ref(warehouse, addNode(session, warehouse, '离开仓库', '她推门离开。', { ending: '离开仓库' }))
    session.setInteractiveEntry(pickup)
    session.upsertInteractiveVariable(null, { id: 'key', name: '有钥匙', type: 'boolean', initial: false })
    addEdge(session, pickup, exit, '继续', 0, { kind: 'continue' })
  })

  const pickup = session.getInteractiveProject()!.flows[0]!.nodes.filter(isInteractiveSceneNode).find(({ name }) => name === '拾取钥匙')!
  selectSceneRollVideo(session, pickup, await uploadProductionVideo(request, dramaId, 'steelblue'))
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const pickupNode = page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /拾取钥匙/ })
  await pickupNode.click()
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  await expect(inspector.getByRole('region', { name: '视频来源' })).toContainText('已选定成片')
  await inspector.getByRole('button', { name: '配置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '交互组件' })
  const name = settings.getByRole('textbox', { name: '动作名称' })
  await name.fill('捡起钥匙')
  await name.press('Enter')
  const open = settings.getByRole('spinbutton', { name: '可触发时间（秒）' })
  await open.fill('0.75')
  await open.press('Enter')
  const close = settings.getByRole('spinbutton', { name: '关闭时间（秒，可留空）' })
  await close.fill('2.25')
  await close.press('Enter')
  await settings.getByRole('button', { name: '添加条件' }).click()
  const effects = settings.getByRole('region', { name: '触发后更新' })
  await effects.getByRole('button', { name: '添加变量更新' }).click()
  await effects.getByRole('combobox', { name: '更新 1 的值' }).click()
  await page.getByRole('option', { name: '是' }).click()
  await settings.getByRole('button', { name: '保存', exact: true }).click()

  await expect.poll(async () => (await restoreDrama(store, dramaId)).getInteractiveProject()?.flows[0]?.nodes[0]?.action)
    .toMatchObject({
      label: '捡起钥匙', openAtMs: 750, closeAtMs: 2250,
      rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: false }] },
      effects: [{ variableId: 'key', operation: 'set', value: true }],
    })
  await page.reload()
  await pickupNode.click()
  await inspector.getByRole('button', { name: '配置', exact: true }).click()
  await expect(name).toHaveValue('捡起钥匙')
  await settings.getByRole('button', { name: '取消' }).click()

  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: 'Play' }).click()
  const play = page.getByRole('complementary', { name: 'Play' })
  const keyValue = play.getByText('有钥匙', { exact: true }).locator('..').locator('dd')
  const trail = play.getByRole('list', { name: '已访问场次' })
  const stage = page.getByRole('region', { name: '拾取钥匙' })
  const video = stage.locator('video')
  const action = stage.getByRole('button', { name: '捡起钥匙' })
  await video.evaluate(async (element: HTMLVideoElement) => {
    if (!element.readyState) await new Promise<void>((resolve) => element.addEventListener('loadedmetadata', () => resolve(), { once: true }))
    element.pause()
    element.currentTime = 0.1
  })
  await expect(action).toHaveCount(0)
  await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 1.25 })
  await expect(keyValue).toHaveText('否')
  await action.click()
  await expect(keyValue).toHaveText('是')
  await expect(action).toHaveCount(0)
  await expect(video).toHaveJSProperty('ended', false)
  await expect(trail.getByRole('heading')).toHaveText(['拾取钥匙'])
  await video.evaluate((element: HTMLVideoElement) => element.play())
  await expect(play.getByRole('status')).toContainText('离开仓库')
})

test('persists a named draw result and clears its binding from the canvas', async ({ page, request, baseURL }) => {
  const { dramaId, store, session } = await saveGraph(request, baseURL, '抽卡结果验收', '仓库', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    const otherFlow = session.addInteractiveFlow('码头')
    const draw = addNode(session, flow, '打开卡包', '她打开卡包。', {
      media: { kind: 'video' }, interactionTemplate: 'draw',
      challenge: { kind: 'draw', id: 'pack', label: '抽卡', openAtMs: 0, outcomes: [{ id: 'rare', label: '结果 1', weight: 1 }] },
    })
    const fallback = addNode(session, flow, '原路返回', '她原路返回。')
    addNode(session, otherFlow, '到达码头', '她到达码头。')
    session.setInteractiveEntry(ref(flow, draw))
    addEdge(session, ref(flow, draw), ref(flow, fallback), '原路返回', 0, { kind: 'continue' })
  })
  const project = session.getInteractiveProject()!
  const flow = project.flows[0]!
  const destination = project.flows[1]!
  const target = { flowId: destination.id, nodeId: destination.nodes[0]!.id }
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const drawNode = page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /打开卡包/ })
  await drawNode.click()
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  await inspector.getByRole('button', { name: '配置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '交互组件' })
  const name = settings.getByRole('textbox', { name: '卡片名称' })
  await name.fill('稀有卡')
  await name.press('Enter')
  await settings.getByRole('combobox', { name: '独立去向' }).click()
  await page.getByRole('option', { name: /到达码头/ }).click()
  await settings.getByRole('button', { name: '保存', exact: true }).click()

  async function savedResult() {
    const saved = (await restoreDrama(store, dramaId)).getInteractiveProject()!.flows.find(({ id }) => id === flow.id)!
    const challenge = saved.nodes.find(({ id }) => id === project.entry!.nodeId)?.challenge
    const result = challenge?.kind === 'draw' ? challenge.outcomes[0] : undefined
    return {
      name: result?.label,
      binding: Boolean(result?.resultEdgeId),
      target: saved.edges.find(({ id, kind }) => kind === 'result' && id === result?.resultEdgeId)?.to,
      routeKinds: saved.edges.map(({ kind }) => kind).sort(),
    }
  }

  await expect.poll(savedResult).toEqual({ name: '稀有卡', binding: true, target, routeKinds: ['continue', 'result'] })
  await page.reload()
  await drawNode.click()
  await inspector.getByRole('button', { name: '配置', exact: true }).click()
  await expect(settings.getByRole('combobox', { name: '独立去向' })).toContainText('到达码头')
  await settings.getByRole('button', { name: '取消' }).click()
  const resultEdge = page.locator('.react-flow').getByRole('button', { name: '结果 · 稀有卡', exact: true })
  await editConnection(page, resultEdge)
  const resultInspector = page.getByRole('dialog', { name: '连线属性' })
  await expect(resultInspector.getByRole('button', { name: '删除连线' })).toHaveCount(0)
  await resultInspector.getByRole('button', { name: '取消' }).click()
  await resultEdge.click({ button: 'right' })
  await page.getByRole('menu', { name: '连线操作' }).getByRole('menuitem', { name: '删除连线' }).click()
  await inspector.getByRole('button', { name: '配置', exact: true }).click()
  await expect(settings.getByRole('combobox', { name: '独立去向' })).toContainText('按条件和默认线继续')
  await settings.getByRole('button', { name: '取消' }).click()
  await expect.poll(savedResult).toEqual({ name: '稀有卡', binding: false, target: undefined, routeKinds: ['continue'] })
})

test('authors a follow-up template and plays it through the configured renderer', async ({ page, request, baseURL }) => {
  test.setTimeout(60_000)
  const { dramaId, store, session } = await saveGraph(request, baseURL, '来电 · 后续选择验收', '停车场', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    const call = ref(flow, addNode(session, flow, '停车场来电', '手机响起。', {
      media: { kind: 'video' }, choiceWindow: { openAtMs: 500 },
    }))
    const answered = ref(flow, addNode(session, flow, '完成通话', '她放下电话。', { ending: '完成通话' }))
    const missed = ref(flow, addNode(session, flow, '错过来电', '铃声停止。', { ending: '错过来电' }))
    addNode(session, flow, '停车场出口', '她到了停车场。', { ending: '抵达停车场' })
    session.setInteractiveEntry(call)
    session.upsertInteractiveVariable(null, { id: 'agrees', name: '同意赴约', type: 'boolean', initial: false })
    session.upsertInteractiveVariable(null, { id: 'answeredCall', name: '接听过', type: 'boolean', initial: false })
    addEdge(session, call, answered, '接听', 0)
    addEdge(session, call, missed, '拒接', 1)
    addEdge(session, call, missed, '无人接听', 2, { kind: 'continue' })
  })
  const callFlow = session.getInteractiveProject()!.flows[0]!
  const call = callFlow.nodes.filter(isInteractiveSceneNode)[0]!
  const answer = callFlow.edges.find(({ label }) => label === '接听')!
  selectSceneRollVideo(session, call, await uploadProductionVideo(request, dramaId, 'steelblue'))
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const callNode = page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /停车场来电/ })
  const nodeInspector = page.getByRole('complementary', { name: '节点属性' })
  await callNode.click()
  await nodeInspector.getByRole('button', { name: '更换组件' }).click()
  await page.getByRole('button', { name: '3D 来电 · 1.1.0' }).click()
  const componentSettings = page.getByRole('dialog', { name: '交互组件' })
  await componentSettings.getByRole('textbox', { name: '来电人' }).fill('顾宁')
  const bindings = componentSettings.getByRole('group', { name: '组件选项绑定' })
  for (const slot of ['接听', '拒接']) {
    const trigger = bindings.getByRole('combobox', { name: slot, exact: true })
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-controls', /.+/)
    const listbox = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`)
    await listbox.getByRole('option', { name: slot, exact: true }).click()
    await expect(trigger).toContainText(slot)
  }
  await componentSettings.getByRole('button', { name: '保存', exact: true }).click()
  await editConnection(page, nodeInspector.getByRole('button', { name: '接听', exact: true }))

  const edgeInspector = page.getByRole('dialog', { name: '连线属性' })
  const acceptEffects = edgeInspector.locator('details').filter({ has: page.getByText('选择时更新', { exact: true }) })
  await acceptEffects.getByText('选择时更新', { exact: true }).click()
  await acceptEffects.getByRole('button', { name: '添加变量更新' }).click()
  await acceptEffects.getByRole('combobox', { name: '更新 1 变量' }).click()
  await page.getByRole('option', { name: '接听过', exact: true }).click()
  await acceptEffects.getByRole('combobox', { name: '更新 1 的值' }).click()
  await page.getByRole('option', { name: '设为 是', exact: true }).click()
  await edgeInspector.getByText('后续选择', { exact: true }).click()
  await edgeInspector.getByRole('button', { name: '添加后续选择' }).click()
  const fixtureMedia = '../../../packages/wrangler/test/consumer-fixture/public'
  await edgeInspector.getByLabel('开场音频', { exact: true }).setInputFiles(fileURLToPath(new URL(`${fixtureMedia}/call-dialogue.mp3`, import.meta.url)))
  const first = edgeInspector.getByRole('textbox', { name: '回应 1' })
  await first.fill('我去停车场')
  await first.press('Enter')
  await edgeInspector.getByRole('button', { name: '添加回应', exact: true }).click()
  const second = edgeInspector.getByRole('textbox', { name: '回应 2' })
  await second.fill('我留在这里')
  await second.press('Enter')
  await expect(edgeInspector.getByRole('combobox', { name: '超时默认回应' })).toHaveCount(0)
  const firstEffects = edgeInspector.getByRole('group', { name: '回应 1 配置' })
  await firstEffects.getByLabel('回应音频', { exact: true }).setInputFiles(fileURLToPath(new URL(`${fixtureMedia}/call-reply-parking.mp3`, import.meta.url)))
  await firstEffects.getByRole('combobox', { name: '独立去向' }).click()
  await page.getByRole('option', { name: /停车场出口$/ }).click()
  await firstEffects.getByRole('button', { name: '添加变量更新' }).click()
  await firstEffects.getByRole('combobox', { name: '更新 1 变量' }).click()
  await page.getByRole('option', { name: '同意赴约', exact: true }).click()
  await firstEffects.getByRole('combobox', { name: '更新 1 的值' }).click()
  await page.getByRole('option', { name: '设为 是', exact: true }).click()
  await expect(edgeInspector.getByText('已添加音频', { exact: true })).toHaveCount(2)
  await edgeInspector.getByRole('button', { name: '保存', exact: true }).click()

  const resultTarget = callFlow.nodes.find(({ name }) => name === '停车场出口')!.id
  const declineEdge = callFlow.edges.find(({ label }) => label === '拒接')!.id
  await expect.poll(async () => {
    const flow = (await restoreDrama(store, dramaId)).getInteractiveProject()?.flows[0]
    const answeredEdge = flow?.edges.find(({ id }) => id === answer.id)
    const followUp = answeredEdge?.followUp
    const call = flow?.nodes.find(({ name }) => name === '停车场来电')
    return {
      template: call?.interactionTemplate,
      plugin: call?.interactionPlugin,
      edgeCount: flow?.edges.length,
      resultTarget: flow?.edges.find(({ id, kind }) => kind === 'result' && id === followUp?.options[0]?.resultEdgeId)?.to.nodeId,
      timeoutMs: followUp?.timeoutMs,
      defaultOptionId: followUp?.defaultOptionId,
      hasIntroAudio: Boolean(followUp?.introAudioRef),
      hasResponseAudio: Boolean(followUp?.options[0]?.audioRef),
      effects: followUp?.options[0]?.effects,
      onAcceptEffects: answeredEdge?.onAcceptEffects,
    }
  }).toEqual({
    template: 'choice-with-follow-up', edgeCount: 4, resultTarget, timeoutMs: undefined, defaultOptionId: undefined,
    hasIntroAudio: true, hasResponseAudio: true,
    effects: [{ variableId: 'agrees', operation: 'set', value: true }],
    onAcceptEffects: [{ variableId: 'answeredCall', operation: 'set', value: true }],
    plugin: {
      id: 'incoming-call-3d', version: '1.1.0', config: { callerName: '顾宁', avatarText: '遥' },
      slotBindings: { answer: answer.id, decline: declineEdge },
    },
  })
  await page.reload()
  await callNode.click()
  await expect(nodeInspector.getByRole('region', { name: '交互组件' })).toContainText('顾宁')
  const toolbar = page.getByRole('toolbar', { name: '剧情流程' })
  await expect(page.locator('.react-flow').getByRole('button', { name: '结果 · 我去停车场', exact: true })).toBeVisible()
  await toolbar.getByRole('button', { name: 'Play' }).click()
  const stage = page.getByRole('region', { name: '停车场来电' })
  const video = stage.locator('video')
  const play = page.getByRole('complementary', { name: 'Play' })
  await expect(stage.getByTestId('call-phone-3d')).toBeVisible()
  await expect(video).toHaveJSProperty('ended', true)
  await expect(play.getByText('等待完成互动')).toBeVisible()
  await expect(play.getByRole('list', { name: '已访问场次' }).getByRole('heading')).toHaveText(['停车场来电'])
  await expect(stage.getByRole('button', { name: '拒接', exact: true })).toBeEnabled()
  await stage.getByRole('button', { name: '接听', exact: true }).click()
  await expect(video).toHaveJSProperty('paused', true)
  await expect(play.getByText('接听过', { exact: true }).locator('..').locator('dd')).toHaveText('是')
  const response = stage.getByRole('button', { name: '我去停车场', exact: true })
  await expect(stage.getByRole('group', { name: '与顾宁通话中' })).toBeVisible()
  await response.click()
  await expect(play.getByText('同意赴约', { exact: true }).locator('..').locator('dd')).toHaveText('是')
  await expect(play.getByRole('status')).toContainText('抵达停车场')

  await toolbar.getByRole('button', { name: '结束 Play' }).click()
  await page.locator('.react-flow').getByRole('button', { name: '结果 · 我去停车场', exact: true }).press('Shift+F10')
  await page.getByRole('menu', { name: '连线操作' }).getByRole('menuitem', { name: '删除连线' }).click()
  await expect.poll(async () => {
    const flow = (await restoreDrama(store, dramaId)).getInteractiveProject()?.flows[0]
    return {
      edgeCount: flow?.edges.length,
      resultBinding: flow?.edges.find(({ id }) => id === answer.id)?.followUp?.options[0]?.resultEdgeId,
    }
  }).toEqual({ edgeCount: 3, resultBinding: undefined })
})

test('authors component paths with flat exits and plays them from the project', async ({ page, request, baseURL }) => {
  test.setTimeout(60_000)
  const catalog = await request.get('/api/interaction-plugins/catalog.json')
  expect(catalog.ok()).toBe(true)
  const { plugins } = await catalog.json() as { plugins: { id: string; version: string }[] }
  test.skip(!plugins.some(({ id, version }) => id === 'incoming-call-3d' && version === '1.2.0'),
    'Requires incoming-call-3d 1.2.0 in the GitHub registry.')
  const { dramaId, store, session } = await saveGraph(request, baseURL, '来电 · 组件路径验收', '停车场', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    const call = ref(flow, addNode(session, flow, '停车场来电', '手机响起。', {
      media: { kind: 'video' }, choiceWindow: { openAtMs: 600 },
    }))
    const parking = ref(flow, addNode(session, flow, '停车场出口', '她走到出口。', { ending: '抵达停车场' }))
    const stay = ref(flow, addNode(session, flow, '原地等待', '她留在原地。', { ending: '留在原地' }))
    session.setInteractiveEntry(call)
    session.upsertInteractiveVariable(null, { id: 'answeredCall', name: '接听过', type: 'boolean', initial: false })
    addEdge(session, call, parking, '去停车场', 0)
    addEdge(session, call, stay, '留在这里', 1)
    addEdge(session, call, stay, '挂断', 2)
    addEdge(session, call, stay, '默认继续', 3, { kind: 'continue' })
  })
  const flow = session.getInteractiveProject()!.flows[0]!
  const call = flow.nodes.filter(isInteractiveSceneNode)[0]!
  selectSceneRollVideo(session, call, await uploadProductionVideo(request, dramaId, 'steelblue'))
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${dramaId}/script`)
  const callNode = page.getByRole('navigation', { name: '场次节点' }).getByRole('button', { name: /停车场来电/ })
  const inspector = page.getByRole('complementary', { name: '节点属性' })
  await callNode.click()
  await inspector.getByRole('button', { name: '更换组件' }).click()
  await page.getByRole('button', { name: '3D 来电 · 1.2.0' }).click()
  const componentSettings = page.getByRole('dialog', { name: '交互组件' })
  const paths = componentSettings.getByRole('group', { name: '组件路径绑定' })
  const answer = paths.getByRole('group', { name: '接听', exact: true })
  await expect(answer.getByRole('combobox')).toHaveCount(0)
  await answer.getByRole('button', { name: '添加回应', exact: true }).click()
  await answer.getByRole('button', { name: '添加回应', exact: true }).click()
  await answer.getByRole('textbox', { name: '回应 1 文案' }).fill('我去停车场')
  await answer.getByRole('textbox', { name: '回应 2 文案' }).fill('我留在这里')
  for (const [label, edge] of [['我去停车场', '去停车场'], ['我留在这里', '留在这里'], ['拒接', '挂断']] as const) {
    await paths.getByRole('button', { name: label, exact: true }).click()
    const trigger = paths.getByRole('combobox', { name: label, exact: true })
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-controls', /.+/)
    const listbox = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`)
    await listbox.getByRole('option', { name: edge, exact: true }).click()
  }
  await paths.getByRole('button', { name: '接听', exact: true }).click()
  await answer.getByRole('button', { name: '添加变量更新' }).click()
  await answer.getByRole('combobox', { name: '更新 1 的值' }).click()
  await page.getByRole('option', { name: '是', exact: true }).click()
  await componentSettings.getByRole('button', { name: '保存', exact: true }).click()

  await expect.poll(async () => {
    const saved = (await restoreDrama(store, dramaId)).getInteractiveProject()!.flows[0]!
    return {
      edges: saved.edges.map(({ kind, label, followUp }) => [kind, label, Boolean(followUp)]),
      paths: saved.nodes.find(({ id }) => id === call.id)?.interactionPlugin?.pathBindings,
    }
  }).toEqual({
    edges: flow.edges.map(({ kind, label }) => [kind, label, false]),
    paths: {
      answer: {
        label: '接听',
        responses: [
          { id: 'response-1', label: '我去停车场' },
          { id: 'response-2', label: '我留在这里' },
        ],
        onSelectEffects: [{ variableId: 'answeredCall', operation: 'set', value: true }],
      },
      'answer/response-1': { label: '我去停车场', edgeId: flow.edges[0]!.id },
      'answer/response-2': { label: '我留在这里', edgeId: flow.edges[1]!.id },
      decline: { label: '拒接', edgeId: flow.edges[2]!.id },
    },
  })
  await page.reload()
  await callNode.click()
  await expect(inspector.getByRole('region', { name: '交互组件' })).toContainText('3D 来电')
  await page.getByRole('toolbar', { name: '剧情流程' }).getByRole('button', { name: 'Play' }).click()
  const stage = page.getByRole('region', { name: '停车场来电' })
  const play = page.getByRole('complementary', { name: 'Play' })
  await stage.getByRole('group', { name: '林遥的来电' }).getByRole('button', { name: '接听', exact: true }).click()
  await expect(stage.locator('video')).toHaveJSProperty('paused', true)
  await expect(play.getByText('接听过', { exact: true }).locator('..').locator('dd')).toHaveText('是')
  await expect(play.getByRole('list', { name: '已访问场次' }).getByRole('heading')).toHaveText(['停车场来电'])
  await stage.getByRole('group', { name: '与林遥通话中' }).getByRole('button', { name: '我去停车场' }).click()
  await expect(play.getByRole('status')).toContainText('抵达停车场')
})

test('loads the GitHub incoming-call plugin in authoring Play', async ({ page, request, baseURL }) => {
  const { dramaId, store, session } = await saveGraph(request, baseURL, '来电插件 · 试播验收', '来电', (session) => {
    const flow = session.getInteractiveProject()!.flows[0]!
    const opening = ref(flow, addNode(session, flow, '夜班开场', '林遥的电话即将打来。'))
    const call = ref(flow, addNode(session, flow, '来电测试', '手机响起。', {
      media: { kind: 'video' },
      choiceWindow: { openAtMs: 600, closeAtMs: 4800 },
      interactionPlugin: {
        id: 'incoming-call',
        version: '1.0.0',
        config: { callerName: '林遥', avatarText: '遥', leftEdgeId: 'decline-call', rightEdgeId: 'answer-call' },
      },
    }))
    const answered = ref(flow, addNode(session, flow, '接通电话', '她听见林遥的声音。', { ending: '电话已接通' }))
    const declined = ref(flow, addNode(session, flow, '拒绝来电', '她把电话放下。', { ending: '来电已拒绝' }))
    session.setInteractiveEntry(opening)
    addEdge(session, opening, call, '继续', 0, { kind: 'continue' })
    addEdge(session, call, answered, '接听', 0, { id: 'answer-call' })
    addEdge(session, call, declined, '拒接', 1, { id: 'decline-call' })
    addEdge(session, call, declined, '未接听', 2, { kind: 'continue' })
  })

  await page.addInitScript(() => {
    localStorage.setItem('dreamloom-language', 'zh-CN')
    document.addEventListener('loadedmetadata', (event) => {
      if (event.target instanceof HTMLVideoElement) event.target.playbackRate = 0.5
    }, true)
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const flow = session.getInteractiveProject()!.flows[0]!
  const call = flow.nodes.filter(isInteractiveSceneNode).find(({ name }) => name === '来电测试')!
  selectSceneRollVideo(session, call, await uploadProductionVideo(request, dramaId, 'steelblue'))
  await store.writeSnapshot(snapshotRowFromSession(session))
  const nodes = page.getByRole('navigation', { name: '场次节点' })
  await page.goto(`/#/dramas/${dramaId}/script`)
  await expect(nodes.getByRole('button', { name: /来电测试/ })).toBeVisible()
  await page.reload()

  const toolbar = page.getByRole('toolbar', { name: '剧情流程' })
  const play = page.getByRole('complementary', { name: 'Play' })
  const trail = play.getByRole('list', { name: '已访问场次' })
  const stage = page.getByRole('region', { name: '来电测试' })
  const video = stage.locator('video')
  const canvas = stage.locator('canvas[data-testid="call-canvas"], canvas[data-animation-time]')
  const animation = () => canvas.evaluate((element: HTMLCanvasElement) => {
    if (element.dataset.animationTime !== undefined) return element.dataset.animationTime
    const pixels = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data
    let hash = 0
    for (let index = 0; index < pixels.length; index += 16) {
      const color = pixels[index]! << 24 | pixels[index + 1]! << 16 | pixels[index + 2]! << 8 | pixels[index + 3]!
      hash = Math.imul(31, hash) + color
    }
    return String(hash | 0)
  })
  const videoTime = () => video.evaluate((element: HTMLVideoElement) => element.currentTime)
  const pluginPath = '/api/interaction-plugins/plugins/incoming-call/1.0.0/plugin.mjs'
  const runtimePath = '/api/interaction-plugins/runtimes/gsap/3.15.1/runtime.mjs'
  const gsapRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === runtimePath) gsapRequests.push(request.url())
  })

  await nodes.getByRole('button', { name: /夜班开场/ }).click()
  const [pluginResponse, gsapResponse] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === pluginPath),
    page.waitForResponse((response) => new URL(response.url()).pathname === runtimePath),
    toolbar.getByRole('button', { name: 'Play', exact: true }).click(),
  ])
  expect(pluginResponse.ok()).toBe(true)
  expect(gsapResponse.ok()).toBe(true)
  await expect(trail.getByRole('heading')).toHaveText(['夜班开场', '来电测试'])
  await expect(canvas).toBeVisible()
  const originalCanvas = await canvas.elementHandle()
  const initialAnimation = await animation()
  await expect.poll(animation, { intervals: [50, 100] }).not.toBe(initialAnimation)

  await page.getByRole('button', { name: '暂停', exact: true }).click()
  const resume = page.getByRole('button', { name: '播放视频', exact: true })
  await expect(resume).toBeVisible()
  await expect(video).toHaveJSProperty('paused', true)
  const pausedAt = await videoTime()
  const pausedAnimation = await animation()
  await canvas.evaluate(async () => {
    for (let frame = 0; frame < 8; frame++) {
      await new Promise(requestAnimationFrame)
    }
  })
  expect(await videoTime()).toBe(pausedAt)
  expect(await animation()).toBe(pausedAnimation)

  await resume.click()
  await expect.poll(videoTime, { intervals: [50, 100] }).toBeGreaterThan(pausedAt)
  await expect.poll(animation, { intervals: [50, 100] }).not.toBe(pausedAnimation)
  expect(await canvas.evaluate((element, original) => element === original, originalCanvas)).toBe(true)
  await stage.getByRole('button', { name: '接听', exact: true }).click()
  await expect(play.getByRole('status')).toContainText('结局 · 电话已接通')

  await play.getByRole('button', { name: '重新开始' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['夜班开场', '来电测试'])
  await expect(canvas).toBeVisible()
  await toolbar.getByRole('button', { name: '结束 Play' }).click()
  await expect(canvas).toHaveCount(0)
  await nodes.getByRole('button', { name: /来电测试/ }).click({ button: 'right' })
  await page.getByRole('menu', { name: '节点操作' }).getByRole('menuitem', { name: '从这里试播' }).click()
  await expect(trail.getByRole('heading')).toHaveText(['来电测试'])
  await expect(canvas).toBeVisible()
  await stage.getByRole('button', { name: '拒接', exact: true }).click()
  await expect(play.getByRole('status')).toContainText('结局 · 来电已拒绝')
  expect(gsapRequests).toEqual([gsapResponse.url()])
})
