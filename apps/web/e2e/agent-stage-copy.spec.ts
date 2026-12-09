import { expect, test } from '@playwright/test'
import { parseCameraAgentResult } from '@dreamloom/script-core'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'

test.use({ locale: 'en-US', viewport: { width: 1600, height: 900 } })

type ToolMessage = { role: 'tool'; tool_call_id: string; content: string }
type ChatRequest = {
  model: string
  stream?: boolean
  tools?: { function: { name: string } }[]
  messages: (ToolMessage | { role: 'user' | 'system' | 'assistant'; content: unknown })[]
}

function toolCall(name: string, input: object) {
  return { tool_calls: [{ index: 0, id: name, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }
}

type Reply = ReturnType<typeof toolCall> | { content: string }

async function startModel(nextReply: (chat: ChatRequest) => Reply) {
  const failures: unknown[] = []
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const chat = JSON.parse(Buffer.concat(chunks).toString()) as ChatRequest
      const metadata = { id: 'web-stage-copy', created: 1, model: chat.model }
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      if (!chat.stream) {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          ...metadata, object: 'chat.completion', usage,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Rainy dock' } }],
        }))
        return
      }
      const reply = nextReply(chat)
      const finishReason = 'tool_calls' in reply ? 'tool_calls' : 'stop'
      const event = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
        ...metadata, object: 'chat.completion.chunk', usage, choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`
      response.writeHead(200, { 'content-type': 'text/event-stream' }).end(
        event({ role: 'assistant', ...reply }, null) + event({}, finishReason) + 'data: [DONE]\n\n',
      )
    } catch (error) {
      failures.push(error)
      response.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: String(error) } }))
    }
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The scripted model did not open a TCP port')
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`, failures,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    }),
  }
}

for (const startPage of ['the scene catalog', 'another open scene']) {
  test(`Web Agent opens and edits a named scene copy in the same chat turn from ${startPage}`, async ({ page, request }, testInfo) => {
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
      const last = chat.messages.findLast((message): message is ToolMessage => message.role === 'tool')
      if (!last) {
        expect(chat.tools?.map(({ function: tool }) => tool.name)).toEqual(expect.arrayContaining([...toolNames]))
        return toolCall(list, {})
      }
      const value = JSON.parse(last.content)
      if (value.error) throw new Error(`${last.tool_call_id} failed: ${JSON.stringify(value.error)}`)
      completedTools.push(last.tool_call_id)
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
          return toolCall(open, { sceneId: copyId })
        case open:
          expect(parseCameraAgentResult(value)).toEqual({ type: 'openStage', sceneId: copyId, name: copyName })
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
      const { scene: original } = await saved.json()
      await expect(await request.post(root, { data: { name: 'Other scene' } })).toBeOK()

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
        await expect(editor.getByRole('button', { name: 'Add camera', exact: true })).toBeEnabled()
      }
      await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
      const chat = page.getByTestId('pi-panel')
      const modelPicker = chat.getByRole('combobox', { name: 'Choose model', exact: true })
      await modelPicker.click()
      await page.getByRole('option', { name: modelName, exact: true }).click()
      await expect(modelPicker).toContainText(modelName)
      await chat.getByRole('textbox').fill(`Find ${baseName}, copy it as ${copyName}, and open the copy to add a ${newObjectName}.`)
      await chat.getByRole('button', { name: 'Send', exact: true }).click()
      await expect.poll(async () => {
        if (model.failures.length) throw model.failures[0]
        return chat.getByText(answer, { exact: true }).isVisible()
      }, { timeout: 45_000 }).toBe(true)
      expect(chatRequests).toHaveLength(1)
      expect(completedTools).toEqual(toolNames)

      await expect(editor).toHaveAttribute('data-stage-editor', copyId!)
      await expect(editor.getByRole('region', { name: 'Scene objects' }).getByRole('listitem')
        .filter({ hasText: /^Storm shelter$/ })).toBeVisible()
      const baseAfter = await request.get(`${root}/${sourceId}`)
      await expect(baseAfter).toBeOK()
      expect((await baseAfter.json()).scene).toEqual(original)
      const copyAfter = await request.get(`${root}/${copyId}`)
      await expect(copyAfter).toBeOK()
      const { scene: copy } = await copyAfter.json()
      expect(copy).toMatchObject({ name: copyName, sourceSceneId: sourceId })
      expect(copy.revision).toBeGreaterThan(1)
      expect(JSON.stringify(copy.state)).toContain(newObjectName)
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
