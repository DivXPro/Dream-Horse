import { expect, test, type WebSocketRoute } from '@playwright/test'

// Drive the same socket messages as the Agent host. Only the command transport is
// simulated. Workbench, its Worker, the edit lease and scene storage are real.
test('Browser Camera Agent edits, rolls back and reopens native meshes', async ({ page, request }) => {
  test.setTimeout(240_000)
  const drama = await request.post('/api/dramas', { data: { name: 'Modeling' } })
  expect(drama.ok()).toBe(true)
  const { id: dramaId } = await drama.json()
  const base = `/api/dramas/${dramaId}`
  const created = await request.post(`${base}/scenes3d`, { data: { name: 'Cabinet' } })
  expect(created.ok()).toBe(true)
  const { scene: { id: sceneId } } = await created.json()

  let socket: WebSocketRoute
  let ready = false
  let serial = 0
  const workers = new Set<string>()
  const resources = new Set<string>()
  page.on('worker', worker => workers.add(worker.url()))
  page.on('response', response => {
    if (response.ok()) resources.add(new URL(response.url()).pathname)
  })
  const endpoint = `${base}/stage-agent`
  await page.routeWebSocket(`**${endpoint}`, ws => {
    socket = ws
    ws.send(JSON.stringify({ type: 'ready', editorId: 'modeling-browser' }))
  })
  await page.route(`**${endpoint}`, async route => {
    const body = route.request().postDataJSON()
    await route.fulfill({ status: 204 })
    if (body.type === 'scene') ready = body.sceneId === sceneId
  })
  async function run(command: object, error?: string) {
    const id = ++serial
    const response = page.waitForRequest(req =>
      req.url().endsWith(endpoint) && req.method() === 'POST' && req.postDataJSON().id === id)
    socket.send(JSON.stringify({ type: 'command', request: {
      id, dramaId, sceneId, turnId: 'modeling', command: { ...command, sceneId },
    } }))
    const body = (await response).postDataJSON()
    expect(body.error, JSON.stringify(body)).toBe(error)
    return body.result ?? body.pipe
  }

  await page.goto(`/#/dramas/${dramaId}/stage/${sceneId}`)
  await expect.poll(() => ready, { timeout: 90_000 }).toBe(true)
  const context = await run({ type: 'inspectContext' })
  expect(context.modeling).toMatchObject({ version: 25, backend: 'rust-wasm' })
  expect(context.readOnlyReason).toBeUndefined()
  const recipe = `result = mesh()
    | vertex("a",0,0,0) | vertex("b",2,0,0)
    | vertex("c",2,1,0) | vertex("d",0,1,0)
    | polyline(["a","b","c","d"],closed=true,edges=["front","right","back","left"])
    | face(edges=["front","right","back","left"],name="panel")
    | extrude(face="panel",delta=[0,0,0.25])
    | bevelEdges(edges=["front","right"],amount=0.05,segments=2,profile=0.5)
    | validate(solid=true)
  `.trim().replace(/\s+/g, ' ')
  const script = `plate = solid(${JSON.stringify(recipe)})
left = mesh()
other = mesh()
door = solid("result = box(1,0.2,2)") | position(3,0,0)
windowFrame = solid("result = box(0.8,0.1,1)") | position(5,0,0)`
  const plan = await run({ type: 'validatePipe', script })
  const execute = (script: string, expectedRevision: number) =>
    ({ type: 'editStage', expectedRevision, operation: { type: 'executePipe', script } })
  const edited = await run(execute(script, plan.revision))
  const { plate, left, other, door, windowFrame } = edited.operation.objects
  expect(plate).toMatch(/^model:/)
  expect(other).toMatch(/^model:/)
  expect([...workers].some(url => url.includes('modeling.worker'))).toBe(true)
  expect([...resources].some(path => path.includes('/kernel') && path.endsWith('.wasm'))).toBe(true)
  const inspect = (objectId: string) => run({ type: 'inspectModel', objectId, topology: true })
  const before = await inspect(plate)
  expect(before.topology.diagnostics.solid).toBe(true)
  expect(before.topology.totals.faces).toBeGreaterThan(6)
  const first = await inspect(left)
  const second = await inspect(other)
  await run(execute(script, plan.revision), 'REVISION_CONFLICT')

  const edits = [
    [{ op: 'createVertex', position: [4, 4, 4] }],
    [{ op: 'connect', vertices: [1, 2] }],
  ].map(ops => JSON.stringify(ops))
  const invalid = `a = object(${JSON.stringify(left)})
b = object(${JSON.stringify(other)})
meshEdit([a,b],${JSON.stringify(edits)})`
  const failure = await run(execute(invalid, before.revision), 'INVALID_STAGE_EDIT')
  expect(failure).toMatchObject({ command: 'meshEdit', reason: 'INVALID_TOPOLOGY', targetIndex: 1 })
  expect(await inspect(left)).toEqual(first)
  expect(await inspect(other)).toEqual(second)
  const valid = invalid.replace(JSON.stringify(edits), JSON.stringify([edits[0], edits[0]]))
  await run(execute(valid, before.revision))
  for (const id of [left, other]) expect((await inspect(id)).topology.totals.vertices).toBe(1)

  async function sources(part?: string) {
    const ids = part ? [plate, part] : [plate]
    const bindings = ids.map((id, i) => `p${i} = object(${JSON.stringify(id)})`)
    const script = [...bindings, part ? 'meshJoin([p0,p1])' : 'meshSeparate(p0)'].join('\n')
    const { revision } = await run({ type: 'validatePipe', script })
    await run({ type: 'editStage', expectedRevision: revision, operation: { type: 'selectModels', objectIds: ids } })
    await run(execute(script, revision))
    return inspect(plate)
  }
  expect((await sources(door)).sources.depth).toBe(1)
  expect((await sources(windowFrame)).sources.depth).toBe(2)
  expect((await sources()).sources.depth).toBe(1)
  const original = await sources()
  expect(original.sources).toBeUndefined()
  expect(original.sourceId).toBe(before.sourceId)
  expect(original.modifiers).toEqual(before.modifiers)
  socket!.send(JSON.stringify({ type: 'turnEnded', turnId: 'modeling' }))

  // Undo and redo precisely the last separation in the interactive editor.
  await expect(page.getByText('Agent 正在编辑，仍可浏览场景')).toBeHidden()
  const outline = page.getByRole('region', { name: '场景对象', exact: true })
  const item = (id: string) => outline.getByText(id.slice('model:'.length), { exact: true })
  await expect(item(door)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(item(door)).toBeHidden()
  await expect(item(windowFrame)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(item(door)).toBeVisible()
  await expect(item(windowFrame)).toBeVisible()

  ready = false
  await page.reload()
  await expect.poll(() => ready, { timeout: 90_000 }).toBe(true)
  const restored = await inspect(plate)
  expect(restored.inputHash).toBe(before.inputHash)
  expect(restored.topology).toEqual(before.topology)

  const knife = `part = solid("result = box(1,1,1)")
meshKnife(part, [[[-0.5,0.25,0.5],[0.1,0.6,0.5],[0.5,0.65,0.5]],[[-0.5,0.25,-0.5],[0.1,0.6,-0.5],[0.5,0.65,-0.5]]])`
  const { revision } = await run({ type: 'validatePipe', script: knife })
  const cut = await run(execute(knife, revision))
  const part = await inspect(cut.operation.objects.part)
  expect(part.modifiers.filter((modifier: { op?: string }) => modifier.op === 'knife')).toHaveLength(2)
  socket!.send(JSON.stringify({ type: 'turnEnded', turnId: 'modeling' }))
})
