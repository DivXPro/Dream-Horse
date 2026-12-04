import type { InteractionChoiceFrame, PluginMountContext, WranglerInteractionPlugin } from '@dreamloom/wrangler-plugin-sdk'
import phone from './index.js'
import workshopPhone from './phone-v1.1.js'

type IncomingCallConfig = ReturnType<typeof workshopPhone.parseConfig>

export default {
  apiVersion: 1,
  supportedTemplates: ['path-choice'],
  parseConfig: workshopPhone.parseConfig,
  renderer: {
    mount(context: PluginMountContext<IncomingCallConfig>) {
      const handset = phone.renderer.mount({
        ...context,
        config: { ...context.config, leftEdgeId: 'decline', rightEdgeId: 'answer' },
        dispatch(intent) {
          if (intent.type === 'choose' || intent.type === 'respond') {
            return context.dispatch({ type: 'select-path', path: intent.type === 'choose' ? intent.edgeId : intent.optionId })
          }
          return context.dispatch(intent)
        },
      })
      let connected = false

      function connect(frame: InteractionChoiceFrame) {
        connected = true
        handset.afterChoice({ ...frame, intent: { type: 'choose', edgeId: 'answer' }, hasFollowUp: true })
      }

      return {
        update(frame) {
          const paths = frame.pathOptions ?? []
          if (!connected && frame.interactionPath?.path === 'answer') {
            handset.update({ ...frame, options: [{ edgeId: 'answer', label: frame.interactionPath.label }] })
            connect({
              ...frame, intent: { type: 'select-path', path: 'answer' },
              signal: AbortSignal.abort(), playAudio: async () => {},
            })
          }
          if (connected && paths.length > 4) throw new Error('The handset display supports up to four responses.')
          handset.update({
            ...frame,
            options: connected ? [] : paths.map(({ path, label }) => ({ edgeId: path, label })),
            ...(connected && paths.length > 0 && {
              followUp: { prompt: '要怎么回应？', options: paths.map(({ path, label }) => ({ id: path, label })) },
            }),
          })
        },
        afterChoice(frame) {
          if (!connected && frame.intent.type === 'select-path' && frame.intent.path === 'answer') connect(frame)
        },
        settle: handset.settle,
        dispose: handset.dispose,
      }
    },
  },
} satisfies WranglerInteractionPlugin<IncomingCallConfig>
