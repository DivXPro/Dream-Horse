import type { PluginMountContext, WranglerInteractionPlugin } from '@dreamloom/wrangler-plugin-sdk'
import legacyPhone from './index.js'

type IncomingCallConfig = {
  callerName: string
  avatarText: string
}

function isSizedText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && [...value].length <= maxLength
}

function parseConfig(input: unknown): IncomingCallConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('The 3D incoming-call configuration must be an object.')
  }
  const { callerName, avatarText } = input as Record<string, unknown>
  if (!isSizedText(callerName, 40) || !isSizedText(avatarText, 4)
    || !Object.hasOwn(input, 'callerName') || !Object.hasOwn(input, 'avatarText')
    || Object.keys(input).some((key) => key !== 'callerName' && key !== 'avatarText')) {
    throw new TypeError('The 3D handset requires callerName (1–40 characters) and avatarText (1–4 characters).')
  }
  return { callerName, avatarText }
}

function mount(context: PluginMountContext<IncomingCallConfig>) {
  const leftEdgeId = context.choiceSlots?.decline
  const rightEdgeId = context.choiceSlots?.answer
  if (!leftEdgeId || !rightEdgeId || leftEdgeId === rightEdgeId) {
    throw new TypeError('The 3D handset requires distinct answer and decline choice slots.')
  }
  const { callerName, avatarText } = context.config
  return legacyPhone.renderer.mount({ ...context, config: { callerName, avatarText, leftEdgeId, rightEdgeId } })
}

export default {
  apiVersion: 1,
  supportedTemplates: ['choice-with-follow-up'],
  parseConfig,
  renderer: { mount },
} satisfies WranglerInteractionPlugin<IncomingCallConfig>
