import { Node } from '@tiptap/core'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { ChoiceRulesSchema, INTERACTIVE_BLOCK_TYPES, JumpTargetSchema } from '@dreamloom/script-core'
import type { InteractiveBlockType } from '@dreamloom/script-core'
import { InteractiveBlockView } from './InteractiveBlockView.js'

const defaultRules = ChoiceRulesSchema.parse({})

function defineInteraction(type: InteractiveBlockType) {
  const hasText = type !== 'jump' && type !== 'choiceJoin'
  return Node.create({
    name: type,
    group: 'block',
    ...(hasText ? { content: 'text*', marks: '' } : { atom: true }),
    isolating: true,
    addAttributes() {
      return {
        blockId: { default: null, rendered: false },
        ...(type === 'choiceGroup' ? { parentOptionId: { default: null, rendered: false } } : {}),
        ...(type === 'choiceOption' || type === 'choiceJoin'
          ? { groupId: { default: null, rendered: false } }
          : {}),
        ...(type === 'choiceOption' ? {
          once: { default: defaultRules.once, rendered: false },
          fallback: { default: defaultRules.fallback, rendered: false },
          conditions: { default: defaultRules.conditions, rendered: false },
          effects: { default: defaultRules.effects, rendered: false },
        } : {}),
        ...(type === 'jump' ? { target: { default: null, rendered: false } } : {}),
      }
    },
    parseHTML() {
      return [{
        tag: `div[data-interaction="${type}"]`,
        getAttrs: (value: HTMLElement | string) => {
          const element = value as HTMLElement
          const blockId = element.getAttribute('data-block-id')
          const groupId = element.getAttribute('data-group-id')
          let fields: unknown = {}
          try {
            fields = JSON.parse(element.getAttribute('data-interaction-fields') ?? '{}')
          } catch {
            return false
          }
          if (type === 'choiceOption') {
            const rules = ChoiceRulesSchema.safeParse(fields)
            return rules.success ? { blockId, groupId, ...rules.data } : false
          }
          if (type === 'jump') {
            const target = JumpTargetSchema.nullable().safeParse(fields)
            return target.success ? { blockId, target: target.data } : false
          }
          return { blockId, groupId }
        },
      }]
    },
    renderHTML({ node }) {
      const { blockId, groupId, target, conditions, effects, once, fallback } = node.attrs
      const fields = type === 'choiceOption' ? { conditions, effects, once, fallback } : target
      const attrs = {
        'data-interaction': type,
        'data-block-id': blockId,
        'data-group-id': groupId,
        'data-interaction-fields': JSON.stringify(fields),
      }
      return hasText ? ['div', attrs, 0] : ['div', attrs]
    },
    addNodeView() {
      const storage = this.editor.extensionStorage as unknown as { scriptSessionBridge?: unknown }
      if (!storage.scriptSessionBridge) return null
      return ReactNodeViewRenderer(InteractiveBlockView, {
        ignoreMutation: ({ mutation }) => {
          const target = mutation.target
          const element = target instanceof Element ? target : target.parentElement
          if (!element?.closest('[data-node-view-content-react]')) return true
          return mutation.type === 'attributes' && element.hasAttribute('data-node-view-content-react')
        },
      })
    },
  })
}

export const InteractiveNodes = INTERACTIVE_BLOCK_TYPES.map(defineInteraction)
