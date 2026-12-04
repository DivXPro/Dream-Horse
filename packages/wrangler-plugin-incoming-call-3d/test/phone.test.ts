import { afterEach, describe, expect, it, vi } from 'vitest'
import legacyPhone from '../src/index.js'
import phone from '../src/phone-v1.1.js'

const config = { callerName: '林遥', avatarText: '遥' }
const choiceSlots = Object.freeze({ answer: 'take-call', decline: 'hang-up' })

afterEach(() => vi.restoreAllMocks())

describe('incoming-call-3d', () => {
  it('retains the 1.0.0 configuration and template contract', () => {
    const legacyConfig = { ...config, leftEdgeId: 'leave', rightEdgeId: 'take', callAudioRef: 'legacy-audio' }
    expect(legacyPhone.parseConfig(legacyConfig)).toEqual(legacyConfig)
    expect(legacyPhone.supportedTemplates).toEqual(['choice', 'choice-with-follow-up'])
  })

  it('maps stable slots to the legacy handset controls without passing a legacy audio ref', () => {
    const handle = {
      supportsFollowUp: false, update: vi.fn(), afterChoice: vi.fn(() => undefined), settle: vi.fn(() => true), dispose: vi.fn(),
    }
    const mount = vi.spyOn(legacyPhone.renderer, 'mount').mockReturnValue(handle)
    const context = {
      container: document.createElement('div'),
      config: phone.parseConfig(config),
      choiceSlots,
      dispatch: vi.fn(),
      prepareAudio: vi.fn(),
      runtimes: {},
    }
    expect(phone.supportedTemplates).toEqual(['choice-with-follow-up'])
    expect(phone.renderer.mount(context)).toBe(handle)
    expect(mount).toHaveBeenCalledExactlyOnceWith({
      ...context, config: { ...config, leftEdgeId: 'hang-up', rightEdgeId: 'take-call' },
    })
  })

  it.each([undefined, { answer: 'take-call' }, { answer: 'same', decline: 'same' }])(
    'rejects missing or duplicate choice bindings before mounting the handset (%j)', (bindings) => {
      const mount = vi.spyOn(legacyPhone.renderer, 'mount')
      expect(() => phone.renderer.mount({
        container: document.createElement('div'), config, dispatch: vi.fn(), runtimes: {},
        ...(bindings && { choiceSlots: bindings }),
      })).toThrow(/choice slots/)
      expect(mount).not.toHaveBeenCalled()
    },
  )

  it.each([
    { ...config, callerName: '' },
    { ...config, callerName: '遥'.repeat(41) },
    { ...config, avatarText: '遥'.repeat(5) },
    { ...config, callAudioRef: 'legacy-audio' },
    { callerName: config.callerName },
  ])('rejects configuration outside the 1.1.0 parameter schema (%j)', (input) => {
    expect(() => phone.parseConfig(input)).toThrow(TypeError)
  })

  it('allows four Unicode characters as avatar text', () => {
    expect(phone.parseConfig({ ...config, avatarText: '🌊🌊🌊🌊' })).toEqual({ ...config, avatarText: '🌊🌊🌊🌊' })
  })
})
