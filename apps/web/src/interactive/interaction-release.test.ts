import { parseFilmManifest } from '@dreamloom/wrangler'
import { afterEach, describe, expect, it, vi } from 'vitest'
import catalogData from '../../interaction-assets/catalog.json'
import cardBoxDrawSample from '../../interaction-assets/samples/card-box-draw.json'
import cardBoxSample from '../../interaction-assets/samples/card-box.json'
import phoneSample from '../../interaction-assets/samples/phone.json'
import phonePaths from '../../interaction-assets/samples/phone-paths.json'
import cardBox from '../../../../packages/wrangler-plugin-card-box/src/index.js'
import { createInteractionCatalog } from './interaction-catalog.js'
import { validateInteractionRelease } from './interaction-release.js'

afterEach(() => vi.unstubAllGlobals())

function catalog() {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
  return createInteractionCatalog(window).pluginCatalog
}

describe('validateInteractionRelease', () => {
  it('accepts the shared sample manifest using its pinned component metadata', async () => {
    await expect(validateInteractionRelease(parseFilmManifest(phoneSample), catalog())).resolves.toEqual([])
  })

  it('offers the native draw release alongside the pinned legacy release', async () => {
    const registry = catalog()
    const definitions = await registry.listComponents()
    expect(definitions.filter(({ id }) => id === 'card-box')).toEqual([
      expect.objectContaining({
        version: '1.0.0',
        authoring: expect.objectContaining({ templates: ['choice-with-follow-up'] }),
      }),
      expect.objectContaining({
        version: '1.1.0',
        authoring: expect.objectContaining({
          templates: ['draw'],
          maxDrawOutcomes: 8,
          defaultConfig: { title: '鎏金花匣' },
          choiceSlots: [],
          paramsSchema: expect.objectContaining({ properties: { title: expect.anything() } }),
        }),
      }),
    ])
    await expect(validateInteractionRelease(parseFilmManifest(cardBoxDrawSample), registry)).resolves.toEqual([])
  })

  it('keeps scene-specific response copy in the project instead of the component catalog', async () => {
    const definitions = await catalog().listComponents()
    const phone = definitions.find(({ id, version }) => id === 'incoming-call-3d' && version === '1.2.0')
    expect(phone?.authoring.interactionPaths).toEqual([
      { path: 'answer', label: '接听', kind: 'group' },
      { path: 'decline', label: '拒接' },
    ])
    expect(phone?.authoring.agentGuide).toMatch(/incoming-call-3d\/1\.2\.0\/agent-guide\.md$/)
    expect(JSON.stringify(phone)).not.toMatch(/停车场|留在这里|parking|stay/)
  })

  it.each([
    ['   ', false],
    ['🌙'.repeat(24), true],
    ['🌙'.repeat(25), false],
  ] as const)('agrees with the card box runtime when the title is %j', async (title, valid) => {
    const manifest = parseFilmManifest(structuredClone(cardBoxSample))
    const ref = manifest.flows[0]!.nodes[0]!.interactionPlugin!
    ref.config.title = title

    const issues = await validateInteractionRelease(manifest, catalog())
    if (valid) {
      expect(issues).toEqual([])
      expect(cardBox.parseConfig(ref.config).title).toBe(title)
    } else {
      expect(issues).toContainEqual(expect.objectContaining({
        code: 'invalidInteractionConfig',
        path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'config', 'title'],
      }))
      expect(() => cardBox.parseConfig(ref.config)).toThrow(TypeError)
    }
  })

  it('accepts the V3 sample and requires every project response to keep its binding', async () => {
    await expect(validateInteractionRelease(parseFilmManifest(phonePaths), catalog())).resolves.toEqual([])
    const manifest = parseFilmManifest(phonePaths)
    const plugin = manifest.flows[0]!.nodes[0]!.interactionPlugin!
    if (!('pathBindings' in plugin) || !plugin.pathBindings) throw new Error('Expected component paths')
    delete plugin.pathBindings['answer/reply-b']
    await expect(validateInteractionRelease(manifest, catalog())).resolves.toContainEqual({
      code: 'missing', path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'pathBindings', 'answer/reply-b'],
    })
  })

  it('requires a project response group for a dynamic path group', async () => {
    const manifest = parseFilmManifest(phonePaths)
    const plugin = manifest.flows[0]!.nodes[0]!.interactionPlugin!
    if (!('pathBindings' in plugin) || !plugin.pathBindings) throw new Error('Expected component paths')
    delete plugin.pathBindings.answer!.responses
    await expect(validateInteractionRelease(manifest, catalog())).resolves.toContainEqual({
      code: 'noResponses', path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'pathBindings', 'answer'],
    })
  })

  it('associates invalid draft references and component fields with their exact positions', async () => {
    const manifest = structuredClone(phoneSample)
    const call = manifest.flows[0]!.nodes[0]!.interactionPlugin!
    call.config.callerName = ''
    call.slotBindings.answer = 'decline-call'
    manifest.flows[0]!.edges[3]!.to.nodeId = 'missing'

    await expect(validateInteractionRelease(parseFilmManifest(manifest), catalog())).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'invalidEdgeRef', path: ['flows', 0, 'edges', 3, 'to'] }),
      expect.objectContaining({ code: 'invalidInteractionConfig', path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'config', 'callerName'] }),
      expect.objectContaining({ code: 'requiresFollowUp', path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'slotBindings', 'answer'] }),
    ]))
  })
})
