import type { UIMessage } from 'ai'
import { expect, test } from 'vitest'
import { injectAgentReferences } from '../src/agent/references.js'

test('passes the referenced stage and exact object ID to the model', () => {
  const message: UIMessage = {
    id: 'user',
    role: 'user',
    parts: [
      { type: 'text', text: 'Move this chair left.' },
      {
        type: 'data-resource-ref',
        data: {
          role: 'context',
          groupId: 'stage-objects',
          ref: {
            v: 1, kind: 'stage-object', id: 'model:Placed / Chair  A',
            dramaId: 'drama_1', sceneId: 'stage_2', snapshot: { label: 'Chair A' },
          },
        },
      },
    ],
  }

  expect(injectAgentReferences([message])[0]?.parts[0]).toMatchObject({
    type: 'text',
    text: expect.stringContaining('sceneId="stage_2", objectId="model:Placed / Chair  A"'),
  })
})

test.each(['character', 'set', 'prop'] as const)('passes a referenced %s to the model', (kind) => {
  const message: UIMessage = {
    id: 'user',
    role: 'user',
    parts: [
      { type: 'text', text: '调整这个资源' },
      {
        type: 'data-resource-ref',
        data: {
          role: 'context', groupId: 'entity-cards',
          ref: { v: 1, kind, id: 'entity_1', dramaId: 'drama_1', snapshot: { label: '资源名称' } },
        },
      },
    ],
  }
  expect(injectAgentReferences([message])[0]?.parts[0]).toMatchObject({
    type: 'text', text: expect.stringContaining(`type=${kind}, id=entity_1, 名称=资源名称`),
  })
})
