import { expect, test, type Page } from '@playwright/test'
import { parseCameraAgentResult } from '@dreamloom/script-core'
import { randomUUID } from 'node:crypto'
import { lastToolMessage, startModel, toolCall } from './fixtures/stage-chat.js'

test.use({ locale: 'en-US', viewport: { width: 1600, height: 900 } })

async function verifyCameraCommand(page: Page) {
  await page.getByTestId('stage-editor').getByRole('button', { name: 'Add', exact: true }).click()
  const command = page.locator('[data-command="add.camera"]')
  await expect(command).toBeVisible()
  await expect(command).toContainText('Add camera')
  await expect(command).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(command).toBeHidden()
}

test('Web Agent renames and deletes a verified 3D scene from the catalog', async ({ page, request }) => {
  test.setTimeout(90_000)
  const provider = `custom-${randomUUID()}`
  const settings = '/api/settings/providers'
  const modelName = 'stage-catalog-test'
  const list = 'list_camera_studio_scenes'
  const rename = 'rename_camera_studio_scene'
  const remove = 'delete_camera_studio_scene'
  const original = 'Temporary dock'
  const renamed = 'Unused dock'
  const answer = 'Removed the temporary scene.'
  let sceneId: string
  let dramaId: string | undefined
  const model = await startModel((chat) => {
    const last = lastToolMessage(chat)
    if (!last) {
      expect(chat.tools?.map(({ function: tool }) => tool.name)).toEqual(expect.arrayContaining([list, rename, remove]))
      return toolCall(list, {})
    }
    const value = JSON.parse(last.content)
    expect(value.error).toBeUndefined()
    if (last.tool_call_id === list) {
      const target = value.scenes.find((scene: { name: string }) => scene.name === original)
      expect(target).toMatchObject({ sceneId, revision: 1 })
      return toolCall(rename, { sceneId, expectedName: target.name, expectedRevision: target.revision, name: renamed })
    }
    if (last.tool_call_id === rename) {
      expect(value).toMatchObject({ sceneId, name: renamed })
      return toolCall(remove, { sceneId, expectedName: value.name, expectedRevision: value.revision })
    }
    expect(last.tool_call_id).toBe(remove)
    expect(value).toEqual({ sceneId, name: renamed, deleted: true })
    return { content: answer }
  })
  try {
    await expect(await request.put(settings, { data: { agentLlm: { providers: {
      [provider]: { added: true, protocol: 'openai', label: modelName, baseUrl: model.baseUrl, model: modelName, apiKey: 'test-key' },
    } } } })).toBeOK()
    const drama = await request.post('/api/dramas', { data: { name: 'Stage catalog' } })
    await expect(drama).toBeOK()
    dramaId = (await drama.json()).id
    const root = `/api/dramas/${dramaId}/scenes3d`
    const created = await request.post(root, { data: { name: original, protocol: 4 } })
    await expect(created).toBeOK()
    sceneId = (await created.json()).scene.id
    await expect(await request.post(root, { data: { name: 'Keep', protocol: 4 } })).toBeOK()
    await page.goto(`/#/dramas/${dramaId}/stage`)
    const open = (name: string) => page.getByRole('button', { name: `Open scene ${name}`, exact: true })
    await expect(open(original)).toBeVisible()
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const chat = page.getByTestId('pi-panel')
    await chat.getByRole('combobox', { name: 'Choose model', exact: true }).click()
    await page.getByRole('option', { name: modelName, exact: true }).click()
    await chat.getByRole('textbox').fill(`Rename ${original} to ${renamed} and then delete that entire scene.`)
    await chat.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => {
      if (model.failures.length) throw model.failures[0]
      return chat.getByText(answer, { exact: true }).isVisible()
    }, { timeout: 45_000 }).toBe(true)
    await expect(open(original)).toHaveCount(0)
    await expect(open(renamed)).toHaveCount(0)
    await expect(open('Keep')).toBeVisible()
    expect((await (await request.get(root)).json()).scenes.map((scene: { name: string }) => scene.name)).toEqual(['Keep'])
  } finally {
    await Promise.allSettled([
      model.close(),
      request.put(settings, { data: { agentLlm: { providers: { [provider]: { added: false } } } } }),
      ...(dramaId ? [request.delete(`/api/dramas/${dramaId}`)] : []),
    ])
  }
})

for (const { startPage, show, protocol } of [
  { startPage: 'the scene catalog', show: true, protocol: 3 },
  { startPage: 'another open scene', show: true, protocol: 3 },
  { startPage: 'the scene catalog', show: false, protocol: 3 },
  { startPage: 'another open scene', show: false, protocol: 3 },
  { startPage: 'the scene catalog', show: false, protocol: 4 },
  { startPage: 'another open scene', show: false, protocol: 4 },
]) {
  const switchEditor = show && startPage === 'another open scene'
  const direct = !show && startPage === 'another open scene'
  test(`Web Agent edits a P${protocol} scene copy ${show ? 'on screen' : 'in the background'} from ${startPage}`, async ({ page, request }, testInfo) => {
    test.setTimeout(90_000)
    const baseName = 'Dock base set'
    const copyName = 'Dock during the storm'
    const newObjectName = 'Storm shelter'
    const modelName = 'stage-copy-test'
    const answer = 'The storm shelter is ready on the copied dock.'
    const provider = `custom-${randomUUID()}`
    const settings = '/api/settings/providers'
    const toolNames = [
      'list_camera_studio_scenes', 'duplicate_camera_studio_scene', 'open_camera_studio_scene',
      'inspect_camera_studio', 'edit_camera_studio_stage',
    ] as const
    const [list, duplicate, open, inspect, edit] = toolNames
    const completedTools: string[] = []
    let sourceId: string | undefined
    let previousRevision: number | undefined
    let copyId: string | undefined
    let dramaId: string | undefined
    let chatSessionId: string | undefined
    const browserActivity: string[] = []
    page.on('domcontentloaded', () => { browserActivity.push(`Document loaded ${page.url()}`) })
    page.on('pageerror', (error) => { browserActivity.push(error.message) })
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/stage-agent')) return
      browserActivity.push('Stage Agent connected')
      socket.on('close', () => { browserActivity.push('Stage Agent disconnected') })
    })
    const model = await startModel((chat) => {
      const last = lastToolMessage(chat)
      if (!last) {
        expect(chat.tools?.map(({ function: tool }) => tool.name)).toEqual(expect.arrayContaining([...toolNames]))
        return toolCall(list, {})
      }
      const value = JSON.parse(last.content)
      if (last.tool_call_id === 'stale-edit') {
        expect(value.error?.code).toBe('REVISION_CONFLICT')
        return toolCall(inspect, { sceneId: copyId })
      }
      if (value.error) throw new Error(`${last.tool_call_id} failed: ${JSON.stringify(value.error)}`)
      if (last.tool_call_id !== 'before-switch') completedTools.push(last.tool_call_id)
      switch (last.tool_call_id) {
        case list: {
          const scenes = value.scenes as { name: string; sceneId: string }[]
          const source = scenes.find(({ name }) => name === baseName)
          expect(source?.sceneId).toBe(sourceId)
          return toolCall(duplicate, { sourceSceneId: source?.sceneId, name: copyName })
        }
        case duplicate:
          expect(value).toMatchObject({ name: copyName, sceneId: expect.any(String), sourceSceneId: sourceId })
          copyId = value.sceneId as string
          expect(copyId).not.toBe(sourceId)
          if (switchEditor) return toolCall(inspect, { sceneId: copyId }, 'before-switch')
          if (direct) return toolCall(inspect, { sceneId: copyId })
          return toolCall(open, { sceneId: copyId, ...(show && { showInUI: true }) })
        case 'before-switch':
          expect(value.sceneId).toBe(copyId)
          previousRevision = value.revision
          return toolCall(open, { sceneId: copyId, showInUI: true })
        case open:
          expect(parseCameraAgentResult(value)).toEqual({ type: 'openStage', sceneId: copyId, name: copyName, ...(!show && { background: true }) })
          if (switchEditor) return toolCall(edit, {
            sceneId: copyId, expectedRevision: previousRevision,
            operation: { type: 'placePrimitive', kind: 'box', name: 'Stale object', position: { x: 1, y: 0, z: 0 } },
          }, 'stale-edit')
          return toolCall(inspect, { sceneId: copyId })
        case inspect: {
          const result = parseCameraAgentResult(value)
          if (result.type !== 'inspect') throw new Error('The Agent did not inspect a scene')
          expect(result.sceneId).toBe(copyId)
          expect(result.objects).toContainEqual(expect.objectContaining({ label: 'Dock platform' }))
          return toolCall(edit, {
            sceneId: result.sceneId, expectedRevision: result.revision,
            operation: { type: 'placePrimitive', kind: 'box', name: newObjectName, position: { x: 2, y: 0, z: 0 } },
          })
        }
        case edit:
          expect(parseCameraAgentResult(value)).toMatchObject({
            type: 'editStage', sceneId: copyId, operation: { name: newObjectName },
          })
          return { content: answer }
        default:
          throw new Error(`Unexpected result: ${last.tool_call_id}`)
      }
    })

    try {
      const providerResponse = await request.put(settings, { data: { agentLlm: { providers: {
        [provider]: { added: true, protocol: 'openai', label: 'Stage copy test', baseUrl: model.baseUrl, model: modelName, apiKey: 'test-key' },
      } } } })
      await expect(providerResponse).toBeOK()
      const createDrama = await request.post('/api/dramas', { data: { name: 'Web Agent scene copies' } })
      await expect(createDrama).toBeOK()
      dramaId = (await createDrama.json()).id as string
      const root = `/api/dramas/${dramaId}/scenes3d`
      const createBase = await request.post(root, { data: { name: baseName } })
      await expect(createBase).toBeOK()
      const { scene: baseScene } = await createBase.json()
      sourceId = baseScene.id as string
      const saved = await request.put(`${root}/${sourceId}`, { data: {
        name: baseName, expectedRevision: baseScene.revision,
        state: {
          definitionVersion: '0.4.0', revisionHistory: [], sheetsById: {
            Scene: { staticOverrides: { byObject: { Placements: { list: JSON.stringify([
              { key: 'Dock platform', primitive: 'box', position: { x: 0, y: 0, z: 0 } },
            ]) } } } },
          },
        },
      } })
      await expect(saved).toBeOK()
      if (protocol === 4) {
        await expect(await request.post(`${root}/${sourceId}/activate`, {
          headers: { 'If-Match': `"${(await saved.json()).scene.revision}"` },
        })).toBeOK()
      }
      const { scene: original } = await (await request.get(`${root}/${sourceId}`)).json()
      const other = await request.post(root, { data: { name: 'Other scene' } })
      await expect(other).toBeOK()
      const otherId = (await other.json()).scene.id

      const chatRequests: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'POST' && new URL(sent.url()).pathname === `/api/dramas/${dramaId}/agent/chat`) {
          chatRequests.push(sent.url())
          chatSessionId = sent.postDataJSON()?.sessionId as string | undefined
        }
      })
      await page.goto(`/#/dramas/${dramaId}/stage`)
      await expect(page.getByRole('button', { name: `Open scene ${baseName}`, exact: true })).toBeVisible()
      const editor = page.getByTestId('stage-editor')
      await expect(editor).toHaveCount(0)
      if (startPage === 'another open scene') {
        await page.getByRole('button', { name: 'Open scene Other scene', exact: true }).click()
        await verifyCameraCommand(page)
      }
      await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
      const chat = page.getByTestId('pi-panel')
      const modelPicker = chat.getByRole('combobox', { name: 'Choose model', exact: true })
      await modelPicker.click()
      await page.getByRole('option', { name: modelName, exact: true }).click()
      await expect(modelPicker).toContainText(modelName)
      const originalUrl = page.url()
      const navigation: string[] = []
      page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) navigation.push(frame.url())
      })
      await chat.getByRole('textbox').fill(`Find ${baseName}, copy it as ${copyName}, and ${show ? 'open the copy on screen to ' : ''}add a ${newObjectName} to the copy.`)
      await chat.getByRole('button', { name: 'Send', exact: true }).click()
      await expect.poll(async () => {
        if (model.failures.length) throw model.failures[0]
        return chat.getByText(answer, { exact: true }).isVisible()
      }, { timeout: 45_000 }).toBe(true)
      expect(chatRequests).toHaveLength(1)
      expect(completedTools).toEqual(direct ? toolNames.filter(name => name !== open) : toolNames)
      if (show) {
        await expect(editor).toHaveAttribute('data-stage-editor', copyId!)
        await expect(editor.getByRole('region', { name: 'Scene objects' }).getByRole('listitem')
          .filter({ hasText: /^Storm shelter$/ })).toBeVisible()
      } else {
        expect(navigation).toEqual([])
        expect(page.url()).toBe(originalUrl)
        if (startPage === 'another open scene') {
          await expect(editor).toHaveAttribute('data-stage-editor', otherId)
          await expect(editor.getByText(newObjectName, { exact: true })).toHaveCount(0)
        } else {
          await expect(editor).toHaveCount(0)
          await expect(page.getByRole('button', { name: `Open scene ${copyName}`, exact: true })).toBeVisible()
        }
        await expect(page.locator('iframe[src*="stage-renderer"]')).toHaveCount(0)
      }
      const baseAfter = await request.get(`${root}/${sourceId}`)
      await expect(baseAfter).toBeOK()
      expect((await baseAfter.json()).scene).toEqual(original)
      const copyAfter = await request.get(`${root}/${copyId}`)
      await expect(copyAfter).toBeOK()
      const { scene: copy } = await copyAfter.json()
      expect(copy).toMatchObject({ name: copyName, sourceSceneId: sourceId })
      expect(copy.revision).toBeGreaterThan(1)
      expect(JSON.stringify(copy.state)).toContain(newObjectName)
      expect(JSON.stringify(copy.state)).not.toContain('Stale object')
    } catch (error) {
      await testInfo.attach('browser navigation and Stage Agent connections', { contentType: 'text/plain', body: browserActivity.join('\n') })
      if (model.failures.length) throw new AggregateError([error, ...model.failures], 'The scripted Web Agent scenario failed')
      throw error
    } finally {
      if (dramaId && chatSessionId) {
        await request.delete(`/api/dramas/${dramaId}/agent/sessions/${chatSessionId}/turns`).catch(() => {})
      }
      await Promise.allSettled([
        model.close(),
        request.put(settings, { data: { agentLlm: { providers: { [provider]: { added: false } } } } }),
        ...(dramaId ? [request.delete(`/api/dramas/${dramaId}`)] : []),
      ])
    }
  })
}

test('Web Agent saves library and custom character poses separately from timed poses', async ({ page, request }) => {
  test.setTimeout(120_000)
  const provider = `custom-${randomUUID()}`
  const settings = '/api/settings/providers'
  const modelName = 'stage-pose-test'
  const stageName = 'Pose rehearsal'
  const answer = 'The guard is posed.'
  const actorName = 'Gate guard'
  const inspect = 'inspect_camera_studio'
  const list = 'list_camera_studio_resources'
  const edit = 'edit_camera_studio_stage'
  let dramaId: string | undefined
  let actorId: string
  let poseId: string
  let boneName: string
  let pathId: string
  let pathClipId: string
  const progressCurve = [
    { time: 0, value: 10, interpolation: 'linear' },
    { time: 1, value: 100, interpolation: 'linear' },
  ]
  let libraryWriteVerified = false
  const model = await startModel((chat) => {
    const last = lastToolMessage(chat)
    if (!last) return toolCall(inspect, {}, 'inspect-stage')
    let value
    try { value = JSON.parse(last.content) } catch { throw new Error(`${last.tool_call_id}: ${last.content}`) }
    if (value.error) throw new Error(`${last.tool_call_id}: ${JSON.stringify(value.error)}`)
    let result: ReturnType<typeof parseCameraAgentResult>
    try { result = parseCameraAgentResult(value) } catch { throw new Error(`${last.tool_call_id}: ${last.content}`) }
    const resources = (input: object, id: string) => toolCall(list, { sceneId: result.sceneId, ...input }, id)
    const change = (operation: object, expectedRevision: number, id: string) =>
      toolCall(edit, { sceneId: result.sceneId, expectedRevision, operation }, id)
    const custom = () => ({ type: 'applyCustomPose', objectId: actorId, basePoseAssetId: poseId,
      bones: [{ name: boneName, rotation: [0, 0.6, 0, 0.8] }] })
    switch (last.tool_call_id) {
      case 'inspect-stage':
        if (result.type !== 'inspect') throw new Error('Missing scene inspection')
        actorId = result.objects!.find(({ label }) => label === actorName)!.objectId
        return resources({ kind: 'pose', objectId: actorId, query: 'arms-akimbo' }, 'find-pose')
      case 'find-pose':
        if (result.type !== 'listResources' || result.entries.length !== 1) throw new Error(`Expected one compatible preset: ${JSON.stringify(result)}`)
        poseId = result.entries[0]!.id
        return resources({ kind: 'pose', objectId: actorId, poseAssetId: poseId }, 'read-pose')
      case 'read-pose':
        if (result.type !== 'listResources') throw new Error('Missing pose details')
        boneName = result.entries[0]!.bones!.find(({ name }) => name === 'mixamorigRightForeArm')!.name
        return toolCall(inspect, { sceneId: result.sceneId }, 'inspect-before-edit')
      case 'inspect-before-edit':
        if (result.type !== 'inspect') throw new Error('Missing revision')
        return change({ type: 'applyPose', objectId: actorId, assetId: poseId }, result.revision, 'set-preset-default')
      case 'set-preset-default':
        return toolCall(inspect, { sceneId: result.sceneId }, 'verify-preset-default')
      case 'verify-preset-default':
        if (result.type !== 'inspect') throw new Error('Missing preset readback')
        expect(result.objects!.find(({ objectId }) => objectId === actorId)?.defaultPose).toEqual({ kind: 'lib', assetId: poseId })
        libraryWriteVerified = true
        return change(custom(), result.revision, 'set-custom-default')
      case 'set-custom-default':
        if (result.type !== 'editStage') throw new Error('Missing custom default receipt')
        return change({ type: 'applyPose', objectId: actorId, assetId: poseId, timeSeconds: 2 }, result.revision, 'set-later-frame')
      case 'set-later-frame':
        if (result.type !== 'editStage') throw new Error('Missing later pose keyframe receipt')
        return change({ ...custom(), timeSeconds: 0 }, result.revision, 'set-initial-frame')
      case 'set-initial-frame':
        expect(result).toMatchObject({ operation: { type: 'applyCustomPose', timeSeconds: 0 } })
        if (result.type !== 'editStage') throw new Error('Missing initial pose receipt')
        return change({ type: 'createCustomPath', points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }], closed: false }, result.revision, 'create-path')
      case 'create-path':
        if (result.type !== 'editStage' || result.operation.type !== 'createCustomPath') throw new Error('Missing path receipt')
        pathId = result.operation.pathId
        return change({ type: 'bindPath', objectId: actorId, pathId, orient: true, influence: 0.8, tilt: true }, result.revision, 'bind-path')
      case 'bind-path':
        if (result.type !== 'editStage') throw new Error('Missing path binding')
        expect(result.operation).toMatchObject({ type: 'bindPath', pathId, orient: true, influence: 0.8, tilt: true })
        return resources({ kind: 'pathClips', objectId: actorId }, 'read-bound-clip')
      case 'read-bound-clip':
        if (result.type !== 'listResources') throw new Error('Missing bound clip')
        expect(result.entries).toMatchObject([{ pathId, startMs: 0 }])
        pathClipId = result.entries[0]!.id
        return toolCall(inspect, { sceneId: result.sceneId }, 'inspect-binding')
      case 'inspect-binding':
        if (result.type !== 'inspect') throw new Error('Missing revision')
        return change({ type: 'removePathClip', objectId: actorId, clipId: pathClipId }, result.revision, 'clear-bound-clip')
      case 'clear-bound-clip':
        if (result.type !== 'editStage') throw new Error('Missing binding removal')
        return change({ type: 'insertPathClip', objectId: actorId, pathId, startMs: 0, durationMs: 2000, orient: true, progressCurve }, result.revision, 'insert-path-clip')
      case 'insert-path-clip':
        if (result.type !== 'editStage' || result.operation.type !== 'insertPathClip') throw new Error('Missing path clip receipt')
        pathClipId = result.operation.clipId
        return resources({ kind: 'pathClips', objectId: actorId }, 'list-path-clips')
      case 'list-path-clips':
        if (result.type !== 'listResources') throw new Error('Missing path clips')
        expect(result.entries).toContainEqual(expect.objectContaining({ id: pathClipId, pathId, durationMs: 2000, progressCurve }))
        return toolCall(inspect, { sceneId: result.sceneId }, 'inspect-path-clip')
      case 'inspect-path-clip':
        if (result.type !== 'inspect') throw new Error('Missing revision')
        return change({ type: 'updatePathClip', objectId: actorId, clipId: pathClipId, durationMs: 3000 }, result.revision, 'update-path-clip')
      case 'update-path-clip':
        if (result.type !== 'editStage') throw new Error('Missing path clip update')
        return change({ type: 'removePathClip', objectId: actorId, clipId: pathClipId }, result.revision, 'remove-path-clip')
      case 'remove-path-clip':
        if (result.type !== 'editStage') throw new Error('Missing path clip removal')
        return { content: answer }
      default:
        throw new Error(`Unexpected step ${last.tool_call_id}`)
    }
  })

  try {
    await expect(await request.put(settings, { data: { agentLlm: { providers: {
      [provider]: { added: true, protocol: 'openai', label: 'Stage pose test', baseUrl: model.baseUrl, model: modelName, apiKey: 'test-key' },
    } } } })).toBeOK()
    const drama = await request.post('/api/dramas', { data: { name: 'Web Agent poses' } })
    await expect(drama).toBeOK()
    dramaId = (await drama.json()).id as string
    const root = `/api/dramas/${dramaId}/scenes3d`
    await expect(await request.put(`/api/dramas/${dramaId}/stage-library/entries/test-arms-akimbo`, { data: {
      entry: { id: 'test-arms-akimbo', kind: 'pose', name: 'Arms akimbo', rig: 'rig-16a71e249f45355b',
        bones: { mixamorigRightForeArm: { rotation: [0, 0, 0, 1] } }, createdAt: 0 },
      blobRefs: [],
    } })).toBeOK()
    const created = await request.post(root, { data: { name: stageName } })
    await expect(created).toBeOK()
    const { scene } = await created.json()
    const position = { x: 0, y: 0, z: 0 }
    await expect(await request.put(`${root}/${scene.id}`, { data: {
      name: stageName, expectedRevision: scene.revision,
      state: { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject: {
        Placements: { list: JSON.stringify([{ key: actorName, libraryEntryId: 'seed-model-fc55d96ed9b27445', position }]) },
      } } } } },
    } })).toBeOK()
    await page.goto(`/#/dramas/${dramaId}/stage`)
    await page.getByRole('button', { name: `Open scene ${stageName}`, exact: true }).click()
    await verifyCameraCommand(page)
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const chat = page.getByTestId('pi-panel')
    await chat.getByRole('combobox', { name: 'Choose model', exact: true }).click()
    await page.getByRole('option', { name: modelName, exact: true }).click()
    const rendererUrls: string[] = []
    page.on('framenavigated', frame => {
      if (frame.url().includes('?stage-renderer')) rendererUrls.push(frame.url())
    })
    await chat.getByRole('textbox').fill('Set a default guard pose, customize the arm, and set the 0 and 2 second poses.')
    await chat.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(async () => {
      if (model.failures.length) throw model.failures[0]
      return chat.getByText(answer, { exact: true }).isVisible()
    }, { timeout: 60_000 }).toBe(true)
    expect(libraryWriteVerified).toBe(true)
    expect(rendererUrls).toEqual([])
    await expect(page.getByTestId('stage-editor')).toHaveAttribute('data-stage-editor', scene.id)
    await expect.poll(async () => {
      const { scene: saved } = await (await request.get(`${root}/${scene.id}`)).json()
      const sheet = saved.state?.sheetsById?.Scene
      const defaultPose = sheet?.staticOverrides?.byObject?.[actorName]?.defaultPose
      const track = sheet?.sequence?.tracksByObject?.[actorName]
      const poseTrack = track?.trackData?.[track.trackIdByPropPath?.['["pose"]']]
      return {
        defaultPose: defaultPose && JSON.parse(defaultPose),
        keyframes: Object.values(poseTrack?.keyframes?.byId ?? {}).map((entry) => {
          const frame = entry as { position: number; value: string }
          return { position: frame.position, value: JSON.parse(frame.value) }
        }),
      }
    }).toMatchObject({
      defaultPose: { kind: 'custom', bones: { [boneName!]: { rotation: [0, 0.6, 0, 0.8] } } },
      keyframes: expect.arrayContaining([
        { position: 0, value: expect.objectContaining({ kind: 'custom' }) },
        { position: 2, value: { kind: 'lib', id: poseId! } },
      ]),
    })
  } catch (error) {
    if (model.failures.length) throw new AggregateError([error, ...model.failures], 'The scripted pose scenario failed')
    throw error
  } finally {
    await Promise.allSettled([
      model.close(),
      request.put(settings, { data: { agentLlm: { providers: { [provider]: { added: false } } } } }),
      ...(dramaId ? [request.delete(`/api/dramas/${dramaId}`)] : []),
    ])
  }
})

for (const [character, assetId] of [
  ['Female', 'seed-model-a61fa9b1cc08f6d6'],
  ['Male', 'seed-model-fc55d96ed9b27445'],
] as const) test(`Web Agent edits skeletal animation tracks for ${character} and persists the result`, async ({ page, request }) => {
  test.setTimeout(120_000)
  const provider = `custom-${randomUUID()}`
  const settings = '/api/settings/providers'
  const modelName = 'stage-animation-test'
  const stageName = 'Animation rehearsal'
  const actorName = 'Performer'
  const answer = 'Animation clips are arranged.'
  let dramaId: string | undefined
  let actorId = ''
  let animationId = ''
  let firstTrack = ''
  let secondTrack = ''
  let clipId = ''
  let revision = 0
  let actionChannel: { kind: 'bone'; boneName: string }
  let actionValue: { position: { x: number; y: number; z: number }; quaternion: { x: number; y: number; z: number; w: number }; scale: { x: number; y: number; z: number } }
  let pathId = ''
  let cameraId = ''
  let seatId = ''
  const failure = (id: string, content: string) => `${id}: ${content}`
  const timing = { startMs: 1000, sourceInMs: 0, sourceOutMs: 500, repeat: 2 }
  const model = await startModel((chat) => {
    const last = lastToolMessage(chat)
    if (!last) return toolCall('inspect_camera_studio', {}, 'inspect')
    let value: unknown
    try { value = JSON.parse(last.content) } catch { throw new Error(failure(last.tool_call_id, last.content)) }
    if (!value || typeof value !== 'object') throw new Error('Missing tool result')
    if ('error' in value) throw new Error(`${last.tool_call_id}: ${JSON.stringify(value.error)}`)
    const result = parseCameraAgentResult(value)
    const read = (kind: string, id: string, extra = {}) => toolCall('list_camera_studio_resources', { sceneId: result.sceneId, kind, ...extra }, id)
    const edit = (operation: object, id: string) => toolCall('edit_camera_studio_stage', { sceneId: result.sceneId, expectedRevision: revision, operation }, id)
    if (result.type === 'editStage') revision = result.revision
    switch (last.tool_call_id) {
      case 'inspect':
        if (result.type !== 'inspect') throw new Error('Missing inspection')
        actorId = result.objects!.find(({ label }) => label === actorName)!.objectId
        revision = result.revision
        return read('model', 'find-female', { query: 'Female' })
      case 'find-female':
        if (result.type !== 'listResources') throw new Error('Missing character models')
        expect(result.entries).toContainEqual(expect.objectContaining({ id: 'seed-model-a61fa9b1cc08f6d6', label: 'Female', rig: 'rig-16a71e249f45355b' }))
        return read('model', 'find-male', { query: 'Male' })
      case 'find-male':
        if (result.type !== 'listResources') throw new Error('Missing character models')
        expect(result.entries).toContainEqual(expect.objectContaining({ id: 'seed-model-fc55d96ed9b27445', label: 'Male', rig: 'rig-16a71e249f45355b' }))
        return read('animation', 'find-animation', { rig: 'rig-16a71e249f45355b', query: 'walk' })
      case 'find-animation':
        if (result.type !== 'listResources') throw new Error('Missing animation resources')
        animationId = result.entries.find((entry) => (entry.durationSeconds ?? 0) >= 0.5)!.id
        return read('animationFrames', 'sample-frames', { animationAssetId: animationId, timesSeconds: [0, 0.5] })
      case 'sample-frames':
        if (result.type !== 'listResources') throw new Error('Missing animation frames')
        expect(result.durationSeconds).toBeGreaterThanOrEqual(0.5)
        expect(result.entries).toHaveLength(32)
        expect(result.entries[0]!.samples).toHaveLength(2)
        expect(result.entries.some(({ samples }) => JSON.stringify(samples?.[0]?.quaternion) !== JSON.stringify(samples?.[1]?.quaternion))).toBe(true)
        expect(result.nextOffset).toBe(32)
        return read('animationFrames', 'sample-next-page', { animationAssetId: animationId, timesSeconds: [0, 0.5], offset: result.nextOffset })
      case 'sample-next-page':
        if (result.type !== 'listResources') throw new Error('Missing animation frame page')
        expect(result.entries.length).toBeGreaterThan(0)
        expect(result.entries.every(({ samples }) => samples?.length === 2)).toBe(true)
        return edit({ type: 'createAnimationTrack', objectId: actorId }, 'create-first')
      case 'create-first':
        if (result.type !== 'editStage' || result.operation.type !== 'createAnimationTrack') throw new Error('Missing track')
        firstTrack = result.operation.trackId
        return edit({ type: 'createAnimationTrack', objectId: actorId }, 'create-second')
      case 'create-second':
        if (result.type !== 'editStage' || result.operation.type !== 'createAnimationTrack') throw new Error('Missing track')
        secondTrack = result.operation.trackId
        return edit({ type: 'insertAnimationClip', objectId: actorId, trackId: firstTrack, assetId: animationId, ...timing }, 'insert')
      case 'insert':
        if (result.type !== 'editStage' || result.operation.type !== 'insertAnimationClip') throw new Error('Missing clip')
        clipId = result.operation.clipId
        return edit({ type: 'updateAnimationClip', objectId: actorId, clipId, ...timing, startMs: 2000 }, 'update')
      case 'update':
        return edit({ type: 'moveAnimationClip', objectId: actorId, clipId, trackId: secondTrack }, 'move')
      case 'move':
        return read('animationTracks', 'verify-move', { objectId: actorId })
      case 'verify-move':
        if (result.type !== 'listResources') throw new Error('Missing tracks')
        expect(result.entries.find(({ id }) => id === secondTrack)?.clips).toEqual([{ id: clipId, assetId: animationId, ...timing, startMs: 2000, rootMotionMode: 'auto' }])
        return edit({ type: 'removeAnimationTrack', objectId: actorId, trackId: firstTrack }, 'remove-track')
      case 'remove-track':
        return edit({ type: 'removeAnimationClip', objectId: actorId, clipId }, 'remove-clip')
      case 'remove-clip':
        return edit({ type: 'insertAnimationClip', objectId: actorId, trackId: secondTrack, assetId: animationId, ...timing }, 'restore')
      case 'restore':
        return read('animationTracks', 'verify-final', { objectId: actorId })
      case 'verify-final':
        if (result.type !== 'listResources') throw new Error('Missing tracks')
        expect(result.entries).toHaveLength(1)
        expect(result.entries[0]).toMatchObject({ id: secondTrack, clips: [{ assetId: animationId, ...timing }] })
        clipId = result.entries[0]!.clips![0]!.id
        return toolCall('get_camera_studio_action', { sceneId: result.sceneId, objectId: actorId, clipId }, 'read-action')
      case 'read-action': {
        if (result.type !== 'getAction') throw new Error('Missing action')
        const channel = result.availableChannels.find((item) => item.kind === 'bone')
        if (!channel || channel.kind !== 'bone') throw new Error('Missing bone channel')
        actionChannel = channel
        return toolCall('get_camera_studio_action', { sceneId: result.sceneId, objectId: actorId, clipId, channel, timeMs: 100 }, 'sample-action')
      }
      case 'sample-action':
        if (result.type !== 'getAction' || !result.sample || !('position' in result.sample)) throw new Error('Missing bone sample')
        actionValue = result.sample
        return edit({ type: 'setActionKeyframe', objectId: actorId, clipId, timeMs: 175, assignment: { channel: actionChannel, value: actionValue } }, 'set-key')
      case 'set-key':
        return edit({ type: 'setActionKeyframe', objectId: actorId, clipId, timeMs: 275, assignment: { channel: actionChannel, value: actionValue } }, 'set-second-key')
      case 'set-second-key':
        return edit({ type: 'moveActionKeyframe', objectId: actorId, clipId, timeMs: 275, toTimeMs: 325, channel: actionChannel }, 'move-key')
      case 'move-key':
        return edit({ type: 'deleteActionKeyframe', objectId: actorId, clipId, timeMs: 325, channel: actionChannel }, 'delete-key')
      case 'delete-key':
        return toolCall('get_camera_studio_action', { sceneId: result.sceneId, objectId: actorId, clipId, channel: actionChannel }, 'verify-key')
      case 'verify-key':
        if (result.type !== 'getAction') throw new Error('Missing edited action')
        expect(result.channels[0]?.keys.some((key) => key.timeMs === 175)).toBe(true)
        expect(result.channels[0]?.keys.some((key) => key.timeMs === 325)).toBe(false)
        return edit({ type: 'createCustomPath', points: [{ x: 0, y: 1, z: 3 }, { x: 2, y: 1, z: 3 }], closed: false }, 'create-camera-path')
      case 'create-camera-path':
        if (result.type !== 'editStage' || result.operation.type !== 'createCustomPath') throw new Error('Missing camera path')
        pathId = result.operation.pathId
        return toolCall('add_camera_studio_camera', { sceneId: result.sceneId }, 'create-camera')
      case 'create-camera':
        if (result.type !== 'createCamera') throw new Error('Missing camera')
        cameraId = result.objectId
        revision = result.revision
        return edit({ type: 'bindCameraPath', objectId: cameraId, pathId, progressMode: 'independent', progress: 0.25, offset: 0.1, influence: 0.8, orient: true, tilt: true, roll: 10 }, 'bind-camera-path')
      case 'bind-camera-path':
        return toolCall('get_camera_studio_camera_path', { sceneId: result.sceneId, objectId: cameraId }, 'read-camera-path')
      case 'read-camera-path':
        if (result.type !== 'getCameraPath') throw new Error('Missing camera path state')
        expect(result).toMatchObject({ status: 'bound', pathId, progressMode: 'independent', progress: 0.25, offset: 0.1, influence: 0.8, orient: true, tilt: true, roll: 10 })
        revision = result.revision
        return edit({ type: 'setCameraPathKeyframe', objectId: cameraId, timeSeconds: 1, progress: 0.5 }, 'key-camera-path')
      case 'key-camera-path':
        return edit({ type: 'unbindCameraPath', objectId: cameraId }, 'unbind-camera-path')
      case 'unbind-camera-path':
        return edit({ type: 'placePrimitive', kind: 'box', position: { x: 0, y: 0, z: 0 }, name: 'Seat' }, 'place-seat')
      case 'place-seat':
        if (result.type !== 'editStage' || result.operation.type !== 'placePrimitive') throw new Error('Missing seat')
        seatId = result.operation.objectId
        return toolCall('measure_camera_studio_seat_contact', { sceneId: result.sceneId, characterId: actorId, seatId, timeSeconds: 2 }, 'measure-seat')
      case 'measure-seat':
        if (result.type !== 'measureSeatContact') throw new Error('Missing seat contact')
        expect(result).toMatchObject({ characterId: actorId, seatId, timeSeconds: 2 })
        expect(result.sampleCount).toBeGreaterThan(0)
        return { content: answer }
      default: throw new Error(`Unexpected step ${last.tool_call_id}`)
    }
  })
  try {
    await expect(await request.put(settings, { data: { agentLlm: { providers: {
      [provider]: { added: true, protocol: 'openai', label: modelName, baseUrl: model.baseUrl, model: modelName, apiKey: 'test-key' },
    } } } })).toBeOK()
    const drama = await request.post('/api/dramas', { data: { name: 'Web Agent animations' } })
    await expect(drama).toBeOK()
    dramaId = (await drama.json()).id as string
    const root = `/api/dramas/${dramaId}/scenes3d`
    const created = await request.post(root, { data: { name: stageName } })
    const { scene } = await created.json()
    await expect(await request.put(`${root}/${scene.id}`, { data: {
      name: stageName, expectedRevision: scene.revision,
      state: { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject: {
        Placements: { list: JSON.stringify([{ key: actorName, libraryEntryId: assetId, position: { x: 0, y: 0, z: 0 } }]) },
      } } } } },
    } })).toBeOK()
    await page.goto(`/#/dramas/${dramaId}/stage`)
    await page.getByRole('button', { name: `Open scene ${stageName}`, exact: true }).click()
    await verifyCameraCommand(page)
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const chat = page.getByTestId('pi-panel')
    await chat.getByRole('combobox', { name: 'Choose model', exact: true }).click()
    await page.getByRole('option', { name: modelName, exact: true }).click()
    await chat.getByRole('textbox').fill('Arrange the performer’s walking animation clips.')
    await chat.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(async () => {
      if (model.failures.length) throw model.failures[0]
      return chat.getByText(answer, { exact: true }).isVisible()
    }, { timeout: 90_000 }).toBe(true)
    await expect.poll(async () => {
      const { scene: saved } = await (await request.get(`${root}/${scene.id}`)).json()
      const raw = saved.state?.sheetsById?.Scene?.staticOverrides?.byObject?.[actorName]?.animationTracks
      return raw ? JSON.parse(raw) : null
    }).toMatchObject({ tracks: [{ id: secondTrack, strips: [{ assetId: animationId, ...timing }] }] })
  } catch (error) {
    if (model.failures.length) throw new AggregateError([error, ...model.failures], 'The animation scenario failed')
    throw error
  } finally {
    await Promise.allSettled([
      model.close(),
      request.put(settings, { data: { agentLlm: { providers: { [provider]: { added: false } } } } }),
      ...(dramaId ? [request.delete(`/api/dramas/${dramaId}`)] : []),
    ])
  }
})
