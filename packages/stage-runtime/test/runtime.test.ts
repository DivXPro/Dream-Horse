import {describe, expect, it} from 'vitest'
import {createLocalStageSession, createRemoteStageSession, createStageTransport, prepareStageMigration} from '../src/index'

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
