import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createDesktopAgentProcess } from '../src/agent-process.js'

const creativeSkills = {
  bundledDir: 'file:///resources/agent/creative-skill-templates/',
  editableDir: 'file:///home/test/.horse/skills/',
}

class Child extends EventEmitter {
  postMessage = vi.fn()
  kill = vi.fn(() => true)
}

function startAgent() {
  const children: Child[] = []
  const agent = createDesktopAgentProcess(() => {
    const child = new Child()
    children.push(child)
    return child
  })
  agent.start({
    systemOrigin: 'http://127.0.0.1:3000',
    dataDir: '/desktop-data',
    skillsDir: 'file:///agent-skills/',
    creativeSkills,
  })
  return { agent, children }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

test('publishes the Agent address only after it is ready and uses the new address after an exit', async () => {
  const { agent, children } = startAgent()
  const firstChild = children[0]!
  firstChild.emit('spawn')
  expect(firstChild.postMessage).toHaveBeenCalledWith({
    systemOrigin: 'http://127.0.0.1:3000',
    dataDir: '/desktop-data',
    skillsDir: 'file:///agent-skills/',
    creativeSkills,
    delegationPublicKey: expect.stringContaining('BEGIN PUBLIC KEY'),
  })
  const ready = Promise.resolve(agent.remoteAgent.origin())
  firstChild.emit('message', { port: 4321 })
  expect((await ready)?.origin).toBe('http://127.0.0.1:4321')

  firstChild.emit('exit', 1)
  await expect(Promise.resolve(agent.remoteAgent.origin())).resolves.toBeUndefined()
  await vi.advanceTimersByTimeAsync(1_000)
  const replacement = children[1]!
  replacement.emit('spawn')
  expect(replacement.postMessage).toHaveBeenCalledWith(expect.objectContaining({ creativeSkills }))
  replacement.emit('message', { port: 4322 })
  expect((await agent.remoteAgent.origin())?.origin).toBe('http://127.0.0.1:4322')

  const closing = agent.close()
  expect(replacement.kill).toHaveBeenCalledTimes(1)
  replacement.emit('exit', 0)
  await closing
  await vi.advanceTimersByTimeAsync(60_000)
  expect(children).toHaveLength(2)
})

test('stops an unready Agent and bounds restart attempts', async () => {
  const { agent, children } = startAgent()
  const firstChild = children[0]!
  firstChild.emit('spawn')
  firstChild.emit('message', { port: 0 })
  const pending = Promise.resolve(agent.remoteAgent.origin())
  await vi.advanceTimersByTimeAsync(15_000)
  await expect(pending).resolves.toBeUndefined()
  expect(firstChild.kill).toHaveBeenCalledTimes(1)
  expect(children).toHaveLength(1)
  firstChild.emit('exit', 1)

  await vi.advanceTimersByTimeAsync(2_000)
  children[1]!.emit('exit', 1)
  await vi.advanceTimersByTimeAsync(2_000)
  children[2]!.emit('exit', 1)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(children).toHaveLength(3)
  await expect(Promise.resolve(agent.remoteAgent.origin())).resolves.toBeUndefined()
  await agent.close()
})
