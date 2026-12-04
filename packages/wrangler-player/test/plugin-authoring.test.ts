// @vitest-environment-options {"url":"https://film.example/view/"}

import { afterEach, describe, expect, it, vi } from 'vitest'
import * as player from '../src/index.js'

const paramsSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: {
    globalFlag: { type: 'boolean' },
    profile: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        'display/name~': { type: 'string', minLength: 1, maxLength: 2 },
        level: { type: 'integer', minimum: 0, maximum: 4, enum: [0, 2, 4] },
        scale: { type: 'number', minimum: 0.5, maximum: 3.5 },
        note: { type: 'string', default: 'annotation' },
      },
      required: ['enabled', 'level', 'scale'],
      additionalProperties: false,
    },
  },
  required: ['profile'],
  additionalProperties: false,
}

const authoring = {
  schemaVersion: 1,
  name: 'Sample',
  templates: ['action'],
  paramsSchema,
  uiSchema: {
    order: ['/profile/level', '/profile/display~1name~0'],
    groups: [{ id: 'input', label: 'Input' }],
    fields: {
      '/profile/level': { widget: 'select', group: 'input' },
      '/profile/display~1name~0': {
        widget: 'textarea',
        visibleWhen: { field: '/profile/enabled', equals: true },
      },
    },
  },
  defaultConfig: { profile: { enabled: true, 'display/name~': '🙂林', level: 2, scale: 0.5 } },
  preview: { manifestUrl: './sample.json', startAt: { flowId: 'demo', nodeId: 'opening' }, media: {} },
}

function list(authoringInput: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    schemaVersion: 1,
    plugins: [{ id: 'sample', version: '1.0.0', moduleUrl: './plugin.mjs', authoring: authoringInput }],
  })))
  return player.createHttpPluginCatalog({ window, url: '/plugins/catalog.json' }).listComponents()
}

afterEach(() => vi.unstubAllGlobals())

describe('interaction parameter schema', () => {
  it('resolves a release guide alongside the existing component authoring fields', async () => {
    const [source] = await list({ ...authoring, agentGuide: './agent-guide.md' })
    expect(source?.authoring.agentGuide).toBe('https://film.example/plugins/agent-guide.md')
    const [remote] = await list({ ...authoring, agentGuide: '/api/interaction-plugins/plugins/sample/1.0.0/agent-guide.md' })
    expect(remote?.authoring.agentGuide).toBe('https://film.example/api/interaction-plugins/plugins/sample/1.0.0/agent-guide.md')
  })

  it.each(['../guide.md', './nested/../guide.md', 'https://external.example/guide.md', './guide.json', './guide.md#entry'])(
    'rejects an unsupported guide path %s', async (agentGuide) => {
      await expect(list({ ...authoring, agentGuide })).rejects.toThrow('/agentGuide')
    },
  )

  it('exposes a shared draw outcome limit from a draw plugin release', async () => {
    const [definition] = await list({ ...authoring, templates: ['draw'], maxDrawOutcomes: 8 })
    expect(definition?.authoring.maxDrawOutcomes).toBe(8)
    await expect(list({ ...authoring, maxDrawOutcomes: 8 })).rejects.toThrow('/maxDrawOutcomes')
    await expect(list({ ...authoring, templates: ['draw'], maxDrawOutcomes: 0 })).rejects.toThrow('/maxDrawOutcomes')
  })

  it('resolves thumbnails using the same trusted origin policy as workshop previews', async () => {
    const [component] = await list({ ...authoring, thumbnailUrl: './thumbnails/sample.webp' })
    expect(component?.authoring.thumbnailUrl).toBe('https://film.example/plugins/thumbnails/sample.webp')
    await expect(list({ ...authoring, thumbnailUrl: 'https://untrusted.example/sample.webp' }))
      .rejects.toMatchObject({ code: 'untrusted-url' })
  })

  it('reports stable JSON Pointer paths and validates fields even when hidden', async () => {
    const [definition] = await list(authoring)
    if (!definition) throw new Error('Missing sample component')

    expect(player.validateInteractionConfig(definition, definition.authoring.defaultConfig)).toEqual([])
    expect(definition.authoring.defaultConfig).toEqual({
      profile: { enabled: true, 'display/name~': '🙂林', level: 2, scale: 0.5 },
    })
    expect(player.validateInteractionConfig(definition, {
      profile: { enabled: false, 'display/name~': '', level: 1.5, scale: Infinity, extra: null },
    }).map(({ path }) => path).sort()).toEqual([
      '/profile/display~1name~0', '/profile/extra', '/profile/level', '/profile/scale',
    ])
    expect(player.validateInteractionConfig(definition, { profile: { level: 6, scale: 0.25 } })
      .map(({ path }) => path).sort()).toEqual(['/profile/enabled', '/profile/level', '/profile/scale'])
    expect(player.validateInteractionConfig(definition, { profile: [] })).toMatchObject([{ path: '/profile' }])
    expect(player.validateInteractionConfig(definition, [])).toMatchObject([{ path: '' }])
    expect(player.validateInteractionConfig(definition, undefined)).toMatchObject([{ path: '' }])
  })

  it.each([
    ['unsupported keyword', { type: 'string', format: 'uri' }],
    ['invalid pattern', { type: 'string', pattern: '[' }],
    ['wrong keyword for type', { type: 'boolean', minimum: 1 }],
    ['mixed enum types', { type: 'integer', enum: [2, '2'] }],
    ['duplicate enum values', { type: 'number', enum: [2, 2] }],
    ['fractional string length', { type: 'string', minLength: 0.5 }],
    ['inverted bounds', { type: 'number', minimum: 3, maximum: 2 }],
    ['array type', { type: 'array' }],
    ['open object', { type: 'object', properties: {}, additionalProperties: true }],
    ['unsafe property name', { type: 'object', properties: JSON.parse('{"__proto__":{"type":"string"}}'), additionalProperties: false }],
  ])('rejects %s at the schema boundary', async (_name, invalid) => {
    await expect(list({
      ...authoring,
      paramsSchema: { ...paramsSchema, properties: { ...paramsSchema.properties, invalid } },
    })).rejects.toThrow(/\/paramsSchema\/properties\/invalid/)
  })

  it('checks string patterns for both drafts and migration', async () => {
    const [definition] = await list({
      ...authoring,
      paramsSchema: {
        ...paramsSchema,
        properties: {
          ...paramsSchema.properties,
          profile: {
            ...paramsSchema.properties.profile,
            properties: {
              ...paramsSchema.properties.profile.properties,
              'display/name~': { type: 'string', minLength: 1, maxLength: 2, pattern: '\\S' },
            },
          },
        },
      },
    })
    if (!definition) throw new Error('Missing sample component')
    const defaults = definition.authoring.defaultConfig
    const draft = { profile: { ...authoring.defaultConfig.profile, 'display/name~': '  ' } }

    expect(player.validateInteractionConfig(definition, draft)).toMatchObject([{ path: '/profile/display~1name~0' }])
    expect(player.migrateInteractionConfig(definition, draft)).toEqual(defaults)
    expect(draft.profile['display/name~']).toBe('  ')
  })

  it('rejects defaults that fail the same parameter schema as drafts', async () => {
    await expect(list({
      ...authoring, defaultConfig: { profile: { enabled: true, level: '2', scale: 0.5 } },
    })).rejects.toThrow(/\/defaultConfig\/profile\/level/)
  })

  it.each([
    ['unknown pointer', { order: ['/profile/missing'] }],
    ['malformed pointer', { order: ['/profile/display~1name~'] }],
    ['duplicate order', { order: ['/profile/level', '/profile/level'] }],
    ['unknown group', { fields: { '/profile/level': { group: 'unknown' } } }],
    ['incompatible widget', { fields: { '/profile/level': { widget: 'switch' } } }],
    ['select without enum', { fields: { '/profile/scale': { widget: 'select' } } }],
    ['visibility on a required field', {
      fields: { '/profile/level': { visibleWhen: { field: '/profile/enabled', equals: true } } },
    }],
    ['visibility across object levels', {
      fields: { '/profile/note': { visibleWhen: { field: '/globalFlag', equals: true } } },
    }],
    ['visibility with an incompatible value', {
      fields: { '/profile/note': { visibleWhen: { field: '/profile/enabled', equals: 'true' } } },
    }],
  ])('rejects %s in the UI schema', async (_name, uiSchema) => {
    await expect(list({ ...authoring, uiSchema })).rejects.toThrow(/\/uiSchema/)
  })

  it.each([
    ['duplicate slot IDs', [{ id: 'answer', label: 'Answer' }, { id: 'answer', label: 'Other' }]],
    ['unsupported follow-up mode', [{ id: 'answer', label: 'Answer', followUp: true }]],
  ])('rejects %s in slot declarations', async (_name, choiceSlots) => {
    await expect(list({ ...authoring, choiceSlots })).rejects.toThrow(/\/choiceSlots/)
  })

  it('loads a tree of stable interaction paths and checks the immediate parent at each level', async () => {
    const paths = [{
      path: 'answer', label: 'Answer', children: [
        { path: 'answer/plan', label: 'Plan', children: [{ path: 'answer/plan/parking', label: 'Parking' }] },
      ],
    }, { path: 'decline', label: 'Decline' }]
    const definition = { ...authoring, templates: ['path-choice'], interactionPaths: paths }
    const [component] = await list(definition)
    expect(component?.authoring.interactionPaths).toEqual(paths)
    await expect(list({ ...definition, interactionPaths: [
      { path: 'answer', label: 'Answer', children: [{ path: 'decline/stay', label: 'Stay' }] },
    ] })).rejects.toThrow(/\/interactionPaths\/0\/children\/0\/path/)
    await expect(list({ ...definition, interactionPaths: [...paths, paths[1]] })).rejects.toThrow(/Duplicate interaction path/)
  })

  it('accepts a dynamic group without component-authored responses', async () => {
    const paths = [
      { path: 'answer', label: 'Answer', kind: 'group' },
      { path: 'decline', label: 'Decline' },
    ]
    const [component] = await list({ ...authoring, templates: ['path-choice'], interactionPaths: paths })
    expect(component?.authoring.interactionPaths).toEqual(paths)
    await expect(list({
      ...authoring,
      templates: ['path-choice'],
      interactionPaths: [{ path: 'answer', label: 'Answer', kind: 'reply' }],
    })).rejects.toThrow(/\/interactionPaths\/0\/kind/)
  })
})

describe('migrateInteractionConfig', () => {
  it('retains compatible nested fields, restores required defaults, and drops retired keys', async () => {
    const [definition] = await list({ ...authoring, defaultConfig: {
      profile: { enabled: true, 'display/name~': '林', level: 2, scale: 0.5 },
    } })
    if (!definition) throw new Error('Missing sample component')
    const previous = {
      globalFlag: false,
      retired: 'value',
      profile: { enabled: false, 'display/name~': 'too long', level: 4, note: 'Preserved', obsolete: 3 },
    }

    const migrated = player.migrateInteractionConfig(definition, previous)

    expect(migrated).toEqual({
      globalFlag: false,
      profile: { enabled: false, 'display/name~': '林', level: 4, scale: 0.5, note: 'Preserved' },
    })
    expect(player.validateInteractionConfig(definition, migrated)).toEqual([])
    expect(migrated.profile).not.toBe(previous.profile)
    expect(migrated.profile).not.toBe(definition.authoring.defaultConfig.profile)
  })

  it('drops optional objects missing a newly required key when no default supplies it', async () => {
    const [definition] = await list({
      ...authoring,
      paramsSchema: { ...paramsSchema, required: [] },
      defaultConfig: {},
    })
    if (!definition) throw new Error('Missing sample component')

    expect(player.migrateInteractionConfig(definition, { profile: { enabled: true, scale: 2 } })).toEqual({})
    expect(player.migrateInteractionConfig(definition, { profile: { enabled: false, scale: 2, level: 4 } }))
      .toEqual({ profile: { enabled: false, scale: 2, level: 4 } })
  })

  it('copies nested defaults when the previous input is absent or malformed', async () => {
    const [definition] = await list(authoring)
    if (!definition) throw new Error('Missing sample component')

    for (const previous of [undefined, null, [], { profile: 'old shape' }]) {
      const migrated = player.migrateInteractionConfig(definition, previous)
      expect(migrated).toEqual(definition.authoring.defaultConfig)
      expect(migrated.profile).not.toBe(definition.authoring.defaultConfig.profile)
      expect(Object.isFrozen(migrated.profile)).toBe(false)
    }
  })
})
