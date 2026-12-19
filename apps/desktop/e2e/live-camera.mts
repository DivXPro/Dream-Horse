import { _electron as electron, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

function inferenceEnvironment(): Record<string, string> {
  const local = process.env.DREAMLOOM_TEST_INFERENCE_URL
  if (local) {
    const url = new URL(local)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password)
      throw new Error('Expected a loopback HTTP inference server')
    return {
      AGENT_LLM_DEFAULT_PROVIDER: 'openai', AGENT_OPENAI_BASE_URL: url.href,
      AGENT_OPENAI_MODEL: 'camera-test', OPENAI_API_KEY: 'local',
    }
  }
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('Set DREAMLOOM_TEST_INFERENCE_URL or DEEPSEEK_API_KEY')
  return { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY, AGENT_LLM_DEFAULT_PROVIDER: 'deepseek' }
}
const provider = inferenceEnvironment()
const work = await mkdtemp(join(tmpdir(), 'camera-live-'))
const start = performance.now()
try {
  const app = await electron.launch({
    args: [fileURLToPath(new URL('../', import.meta.url)), '--user-data-dir=' + join(work, 'profile')],
    env: {
      PATH: process.env.PATH ?? '', HOME: work, TMPDIR: tmpdir(),
      ...provider,
      DREAMLOOM_USER_DATA_DIR: work, DREAMLOOM_DESKTOP_AGENT_MODE: 'subprocess',
      DREAMLOOM_DISABLE_AUTO_UPDATE: '1', OCR_AUTO_INSTALL: '0',
    },
  })
  app.process().stderr?.on('data', (bytes: Buffer) => {
    const codes = bytes.toString().match(/(?:unauthorized|insufficient balance|statusCode: \d+|rate limit|bad request|invalid_request_error|invalid schema|invalid API key|invalid model|fetch failed|AI_APICallError|ECONNRESET|certificate|ENOTFOUND|ETIMEDOUT|tool_choice|tool_calls|reasoning_content|context length|context window|invalid tools|invalid parameter)/gi)
    if (codes) console.error('provider diagnostics', [...new Set(codes)])
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(60_000)
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const create = (url: string, body: object) =>
      page.evaluate(async ({ url, body }) => {
        const response = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        if (!response.ok) throw new Error('Fixture creation: ' + response.status)
        return response.json()
      }, { url, body })
    const dramaId: string = (await create('/api/dramas', { name: 'Live camera test' })).id
    const { scene } = await create('/api/dramas/' + dramaId + '/scenes3d', { name: 'Studio', protocol: 4 })
    const sceneId: string = scene.id
    await page.evaluate(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.reload()
    await page.evaluate(id => { location.hash = '#/stage/' + id }, sceneId)
    const status = page.getByTestId('stage-share-p4-status')
    const leaveStage = async () => {
      const list = '#/dramas/' + dramaId + '/stage'
      await page.evaluate(hash => { location.hash = hash }, list)
      await expect(status).toHaveCount(0)
      await expect.poll(() => new URL(page.url()).hash).toBe(list)
    }
    const sync = async (revision: number) => {
      await expect(status).toContainText('v' + revision + ' ·', { timeout: 60_000 })
    }
    await sync(0)
    const read = () => page.evaluate(async ({ dramaId, sceneId }) => {
      const result = await fetch('/api/dramas/' + dramaId + '/scenes3d/' + sceneId)
      if (!result.ok) throw new Error('Scene read: ' + result.status)
      const data = await result.json()
      if (data.protocol !== 4 || !data.collaboration) throw new Error('Protocol 4 required')
      return data.scene.state.sheetsById.Scene.staticOverrides.byObject
    }, { dramaId, sceneId })
    const before = await read()
    const result = await page.evaluate(async ({ dramaId, sceneId, expectedProvider }) => {
      const base = '/api/dramas/' + dramaId + '/agent'
      const registry = await (await fetch(base + '/providers')).json()
      if (registry.defaultProvider !== expectedProvider) throw new Error('Unexpected active provider')
      const headers = { 'content-type': 'application/json' }
      const created = await fetch(base + '/sessions', { method: 'POST', headers, body: '{}' })
      if (!created.ok) throw new Error('Session creation: ' + created.status)
      const { session } = await created.json()
      const text = '请操作当前摄影棚场景 ' + sceneId + '。先用 inspect_camera_studio 核对场景和修订，再用 edit_camera_studio_stage 放置一个名为 LiveBox 的 box，位置为 (1,2,3)。只执行一次写入，确认成功后简短回复。'
      const response = await fetch(base + '/chat', {
        method: 'POST', headers, signal: AbortSignal.timeout(19 * 60_000),
        body: JSON.stringify({ sessionId: session.id, messages: [
          { id: crypto.randomUUID(), role: 'user', parts: [{ type: 'text', text }] },
        ] }),
      })
      const stream = await response.text()
      const failure = /"errorText":"([^"]*)"/.exec(stream)?.[1]
      if (failure) throw new Error('Chat error: ' + (failure.match(/An error occurred\.|HTTP \d+|^AGENT_[A-Z_]+|invalid|balance|rate limit|context length|unauthorized/i)?.[0] ?? 'provider rejected request'))
      const events = stream.split(/\r?\n/).filter(line => line.startsWith('data: {'))
        .map(line => JSON.parse(line.slice(6)))
      const completed = events.filter(event => event.type === 'tool-input-available'
        && events.some(output => output.type === 'tool-output-available'
          && output.toolCallId === event.toolCallId && output.output?.sceneId === sceneId))
      return {
        status: response.status,
        tools: completed.map(event => event.toolName),
        finished: events.some(event => event.type === 'finish'),
        error: events.some(event => event.type === 'error' || event.type === 'tool-output-error'),
      }
    }, { dramaId, sceneId, expectedProvider: provider.AGENT_LLM_DEFAULT_PROVIDER })
    console.log('Agent stream', result)
    expect(result).toEqual({
      status: 200, tools: ['inspect_camera_studio', 'edit_camera_studio_stage'], finished: true, error: false,
    })
    await sync(1)
    console.log('Authoritative edit received')
    const after = await read()
    const placements = JSON.parse(after.Placements.list) as Array<{ key: string, position: object }>
    const box = placements.find(item => item.key === 'LiveBox')
    expect(box).toMatchObject({ primitive: 'box' })
    expect({ ...box!.position, ...after.LiveBox?.position }).toEqual({ x: 1, y: 2, z: 3 })
    await page.getByRole('button', { name: '撤销我的操作' }).click()
    await sync(2)
    expect(await read()).toEqual(before)
    await page.getByRole('button', { name: '重做我的操作' }).click()
    await sync(3)
    expect(await read()).toEqual(after)
    console.log('History verified')
    await leaveStage()
    await page.reload()
    await page.evaluate(id => { location.hash = '#/stage/' + id }, sceneId)
    await sync(3)
    expect(await read()).toEqual(after)
    await leaveStage()
    console.log('Live subprocess camera edit, undo, redo and reload passed', Math.round(performance.now() - start), 'ms')
  } finally {
    await app.close()
  }
} finally {
  await rm(work, { recursive: true, force: true })
}
