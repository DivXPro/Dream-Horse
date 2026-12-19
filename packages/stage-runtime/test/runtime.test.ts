import {once} from 'node:events'
import {createServer} from 'node:http'
import {bindEdit, createSharedAuthority, type SharedRequest} from '@dreamerbird/workbench/collaboration'
import {describe, expect, it} from 'vitest'
import {createLocalStageSession, createRemoteStageSession, createRemoteStageTransport, createStageTransport, prepareStageMigration} from '../src/index'

function scene() {
  return {
    definitionVersion: '0.4.0', revisionHistory: ['baseline'],
    sheetsById: {Scene: {staticOverrides: {byObject: {Placements: {list: '[]'}}},
      sequence: {type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {}}}},
  }
}

describe('stage runtime', () => {
  it('validates migration without mutating the source and rejects malformed scenes', () => {
    const input = scene()
    const before = JSON.stringify(input)
    expect(prepareStageMigration(input)).toBeDefined()
    expect(JSON.stringify(input)).toBe(before)
    expect(() => prepareStageMigration({})).toThrow()
  })

  it('opens and closes a real local SDK session', async () => {
    const session = createLocalStageSession({scene: 'scene', actorId: 'user', state: scene()})
    expect((await session.join()).ok).toBe(true)
    expect(session.targets()).toEqual(expect.any(Array))
    expect(session.assetHealth()).toEqual([])
    expect((await session.close()).ok).toBe(true)
    expect((await session.join()).ok).toBe(false)
  })

  it('preserves protocol failures and closes a remote session', async () => {
    const kinds: string[] = []
    const transport = createStageTransport(async (request) => {
      kinds.push(request.kind)
      return request.kind === 'leave' ? {ok: true} : {ok: false, code: 'DENIED', message: 'denied'}
    })
    const session = createRemoteStageSession({transport, pollMs: 60_000})
    expect(await session.join()).toMatchObject({ok: false, code: 'DENIED'})
    await session.close()
    expect(kinds).toContain('leave')
  })
})

it('activates a never-saved scene and preserves legacy labels without mutating the source', () => {
  expect(prepareStageMigration(null)).toMatchObject({sheetsById: {Scene: {}}})
  const state = scene()
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  Object.assign(objects, {
    Placements: {list: JSON.stringify([{key: 'Box', uid: 'box', primitive: 'box', position: {x: 0, y: 0, z: 0}}])},
    Box: {position: {x: 0, y: 0, z: 0}},
    'DreamLoom / Object Names': {names: '{"Box":"My box"}'},
  })
  const migrated = prepareStageMigration(state)
  expect(migrated).toMatchObject({sheetsById: {Scene: {staticOverrides: {byObject: {
    'Workbench / Outline': {data: expect.stringContaining('My box')},
  }}}}})
  expect(objects).not.toHaveProperty('Workbench / Outline')
})

it('keeps the default write requests open longer than reads and respects explicit timeouts', async () => {
  const host = createSharedAuthority({scene: 'slow', state: scene(), now: Date.now, ttl: 40_000})
  const actor = {type: 'human', id: 'alice', scene: 'slow', session: 'alice'} as const
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const {request} = JSON.parse(Buffer.concat(chunks).toString()) as {request: SharedRequest}
    const reply = setTimeout(() => {
      const result = host.handle(actor, request)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(result))
    }, 10_250)
    res.once('close', () => clearTimeout(reply))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing test server port')
    const options = {url: 'http://127.0.0.1:' + address.port + '/protocol', token: '', sessionId: actor.session}
    const transport = createRemoteStageTransport(options)
    const limited = createRemoteStageTransport({...options, timeoutMs: 100})
    const edit = bindEdit('box', {operation: 'place_primitive', args: ['box', [0, 0, 0]], options: {name: 'Box'}})
    const request: SharedRequest = {
      kind: 'acquire', base: 0, incarnation: host.record().incarnation, intent: {kind: 'edit', edits: [edit]},
    }
    const [acquired] = await Promise.all([
      transport.send(request),
      expect(transport.send({kind: 'inspect'})).rejects.toMatchObject({name: 'AbortError'}),
      expect(limited.send(request)).rejects.toMatchObject({name: 'AbortError'}),
    ])
    if (!acquired.ok || !acquired.lease) throw new Error(JSON.stringify(acquired))
    const {id, fence} = acquired.lease
    expect(await transport.send({kind: 'commit', id, fence, requestId: 'slow-write'}))
      .toMatchObject({ok: true, receipt: {revision: 1}})
    expect(host.record().revision).toBe(1)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
}, 35_000)
