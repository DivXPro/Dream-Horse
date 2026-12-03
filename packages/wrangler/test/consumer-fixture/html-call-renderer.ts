import type {
  FilmInteractionIntent,
  FilmInteractionResult,
} from '@dreamloom/wrangler'
import type { InteractionFrame, InteractionRendererHandle } from '@dreamloom/wrangler/web'

type IncomingCallConfig = {
  callerName: string
  avatarText: string
  leftEdgeId: string
  rightEdgeId: string
}

type MountContext = {
  container: HTMLElement
  config: Readonly<IncomingCallConfig>
  dispatch(intent: FilmInteractionIntent): FilmInteractionResult
}

function parseConfig(input: unknown): IncomingCallConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('The HTML incoming-call renderer requires a configuration object.')
  }
  const { callerName, avatarText, leftEdgeId, rightEdgeId } = input as Record<string, unknown>
  if ([callerName, avatarText, leftEdgeId, rightEdgeId].some((value) => typeof value !== 'string' || !value.trim())
    || leftEdgeId === rightEdgeId) {
    throw new TypeError('The HTML incoming-call renderer requires two distinct choice IDs.')
  }
  return { callerName, avatarText, leftEdgeId, rightEdgeId } as IncomingCallConfig
}

function mount({ container, config, dispatch }: MountContext): InteractionRendererHandle {
  const document = container.ownerDocument
  const root = document.createElement('div')
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', '来电选项')
  root.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;pointer-events:none'
  const card = document.createElement('div')
  card.className = 'incoming-call-card'
  card.style.pointerEvents = 'auto'
  const avatar = document.createElement('div')
  avatar.className = 'caller-avatar'
  avatar.setAttribute('aria-hidden', 'true')
  avatar.textContent = config.avatarText
  const identity = document.createElement('div')
  identity.className = 'caller-identity'
  const kind = document.createElement('p')
  kind.textContent = '来电'
  const heading = document.createElement('h2')
  heading.textContent = config.callerName
  identity.append(kind, heading)
  const actions = document.createElement('div')
  actions.className = 'call-actions'
  const listeners = new AbortController()
  const choices = [config.leftEdgeId, config.rightEdgeId].map((edgeId, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.edgeId = edgeId
    button.className = edgeId === config.leftEdgeId ? 'call-action decline' : 'call-action answer'
    const icon = document.createElement('span')
    icon.className = 'call-action-icon'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = '☎︎'
    button.append(icon)
    button.addEventListener('click', () => dispatch({ type: 'choose', edgeId }), { signal: listeners.signal })
    actions.append(button)
    return { edgeId, button, index }
  })
  card.append(avatar, identity, actions)
  root.append(card)
  container.replaceChildren(root)

  return {
    update(frame: InteractionFrame) {
      for (const { edgeId, button, index } of choices) {
        const option = frame.options.find((item) => item.edgeId === edgeId)
        button.hidden = option === undefined
        const label = option?.label.trim() || (index === 0 ? '拒接' : '接听')
        const text = button.lastChild
        if (text?.textContent !== label) {
          if (text?.nodeType === Node.TEXT_NODE) text.textContent = label
          else button.append(label)
        }
      }
    },
    dispose() {
      listeners.abort()
      root.remove()
    },
  }
}

export const htmlCallRenderer = {
  apiVersion: 1 as const,
  supportedTemplates: ['choice'] as const,
  parseConfig,
  renderer: { mount },
}
