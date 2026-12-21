import { Extension } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Suggestion } from '@tiptap/suggestion'
import type { Character, CharacterId, Prop, PropId } from '@dreamloom/script-core'
import { createEntityMentionRenderer } from './entity-mention-popup.js'

/** @ 实体选择分类:全部 / 角色 / 道具。 */
export type EntityMentionCategory = 'all' | 'character' | 'prop'

/** 候选实体:角色或道具(查询过滤后按角色在前、道具在后排序)。 */
export type EntityMentionItem =
  | { kind: 'character'; character: Character }
  | { kind: 'prop'; prop: Prop }

/** 提交给 command 的选择结果;prop 携带名称快照供插入节点保存。 */
export type EntityMentionSelection =
  | { kind: 'character'; id: CharacterId }
  | { kind: 'prop'; id: PropId; name: string }

/**
 * 统一 @ suggestion 的 plugin key。名字沿用历史值,ShotDescriptionEditor
 * 等既有接入按此 key 检查激活状态。
 */
export const mentionSuggestionPluginKey = new PluginKey('characterMentionSuggestion')

/**
 * Blocks the @ suggestion may trigger in: ordinary prose only. Structured
 * blocks (scene heading, character cue) edit through their own pickers and
 * their schema content is `text*`, so a mention could never land there.
 */
const MENTION_BLOCK_TYPES = [
  'action',
  'dialogue',
  'parenthetical',
  'subtitle',
  'note',
  'paragraph',
]

/** Whitespace prefixes that allow @ to trigger: half/full-width space. */
const ALLOWED_PREFIXES = [' ', '　']

type SessionBridge = {
  session?: unknown
  dictionary?: import('@dreamloom/script-core').EntityDictionary
}

/**
 * 统一实体 @ suggestion:角色与道具共用同一个触发、查询、分类与键盘
 * 交互(见 entity-mention-popup.ts)。道具候选仅在宿主 schema 注册了
 * propMention 节点时提供(如纯角色的 ShotDescriptionEditor 不会列出
 * 也无法插入道具)。UI/交互由 registry 里的 propActions.createProp 接管
 * 显式创建流程。
 */
export const EntityMentionSuggestion = Extension.create({
  name: 'entityMentionSuggestion',
  addProseMirrorPlugins() {
    const editor = this.editor
    // 弹出判定需要插件的 prev 状态,而 apply 期间 editor.state 仍是 dispatch
    // 前的旧 state(appendTransaction 级联中尤甚),getState 拿不到 apply#1
    // 写入的新状态。allow 与 shouldShow 在同一条求值链中先后被调用且
    // allow 收到 isActive=prev.active,用闭包在两者间传递。
    let wasActive = false
    return [
      Suggestion<EntityMentionItem, EntityMentionSelection>({
        pluginKey: mentionSuggestionPluginKey,
        editor,
        char: '@',
        // 只在文本开头或(半/全角)空格后触发:默认前缀门控即"起始或空白",
        // 显式列出是为了纳入全角空格。
        allowedPrefixes: ALLOWED_PREFIXES,
        allow: ({ state, range, isActive }) => {
          wasActive = isActive === true
          const $from = state.doc.resolve(range.from)
          return MENTION_BLOCK_TYPES.includes($from.parent.type.name)
        },
        // 弹出时机:光标移动/选区变化(无 doc 变化)绝不弹出——否则把光标
        // 移到一个已有的 @ 上会重新打开选择器;已弹出(键入查询、IME 组合、
        // 脚本编辑器 appendTransaction 的选区修正)则保持。
        shouldShow: ({ transaction }) => {
          if (wasActive) return true
          if (!transaction.docChanged) return false
          return transaction.steps.some(
            (step) =>
              step instanceof ReplaceStep &&
              step.slice.content
                .textBetween(0, step.slice.content.size, '\0', '\0')
                .includes('@'),
          )
        },
        items: ({ query }) => {
          const dictionary = (
            editor.extensionStorage as unknown as Record<string, SessionBridge>
          ).scriptSessionBridge?.dictionary
          if (!dictionary) return []
          const q = query.trim().toLowerCase()
          const characters = dictionary
            .getCharacters()
            .filter((character) => q === '' || character.name.toLowerCase().includes(q))
            .map((character) => ({ kind: 'character' as const, character }))
          // 宿主 schema 没有 propMention 节点时只提供角色,避免插入
          // 不存在的节点类型。
          const props = editor.schema.nodes.propMention
            ? dictionary
                .getProps()
                .filter((prop) => q === '' || prop.name.toLowerCase().includes(q))
                .map((prop) => ({ kind: 'prop' as const, prop }))
            : []
          return [...characters, ...props]
        },
        command: ({ editor: current, range, props: selected }) => {
          // Append a trailing space (unless one follows already) so the caret
          // lands in real text AFTER the tag: a collapsed cursor at the atom
          // boundary paints inside the tag's edge in Chromium, which reads as
          // "the name is still editable".
          const nextChar = current.state.doc.textBetween(range.to, range.to + 1, '\0', '\0')
          const addSpace = !/\s/.test(nextChar)
          const node =
            selected.kind === 'character'
              ? { type: 'characterMention', attrs: { characterId: selected.id } }
              : { type: 'propMention', attrs: { propId: selected.id, name: selected.name } }
          current
            .chain()
            .focus()
            .insertContentAt(range, [
              node,
              ...(addSpace ? [{ type: 'text', text: ' ' }] : []),
            ])
            .setTextSelection(range.from + (addSpace ? 2 : 1))
            .run()
        },
        render: () => createEntityMentionRenderer(mentionSuggestionPluginKey),
      }),
    ]
  },
})
