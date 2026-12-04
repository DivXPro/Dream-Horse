import { parseFilmManifest } from '@dreamloom/wrangler'
import { afterEach, describe, expect, it, vi } from 'vitest'
import catalogData from '../../interaction-assets/catalog.json'
import phoneSample from '../../interaction-assets/samples/phone.json'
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
