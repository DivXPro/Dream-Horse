import { Extension } from '@tiptap/core'
import type { CommandProps } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { createId } from '@dreamloom/script-core'
import type { CharacterId, EntityDictionary, PropId } from '@dreamloom/script-core'
import { parseHeadingFields } from '../editor/format.js'
import { resolveCharacterName } from './character-name.js'
import { resolvePropName } from './prop-name.js'
import { tEditor } from '../i18n/index.js'

/**
 * Block format conversion ("turn into"): convert every block touched by the
 * current selection to another block type.
 *
 * Content-handling rules:
 * - Prose → prose (action/dialogue/parenthetical/transition/note): the content
 *   is kept verbatim, inline character-mention atoms included.
 * - Anything → structured (sceneHeading/characterCue, whose content model is
 *   `text*`): the content only survives when it is DIRECTLY convertible —
 *   a heading-looking text parses into the heading triple, a character name
 *   matches the dictionary (mention atoms resolve to their display name
 *   first). Anything else is not representable in the target structure, so
 *   the source content is dropped and the block becomes a BLANK block of the
 *   new format (null ids, empty fields).
 * - Structured → prose: the raw text is kept (a linked character cue uses its
 *   latest dictionary name instead); the structured attributes
 *   (sceneId/setId/characterId…) are dropped.
 */

export const PROSE_BLOCK_TYPES = [
  'action',
  'dialogue',
  'parenthetical',
  'transition',
  'subtitle',
  'note',
] as const

export const CONVERTIBLE_BLOCK_TYPES = [
  'sceneHeading',
  'characterCue',
  ...PROSE_BLOCK_TYPES,
] as const

export type ConvertibleBlockType = (typeof CONVERTIBLE_BLOCK_TYPES)[number]

/**
 * Lazily resolved block-type label for the current language — in-package UI
 * (drag-handle gutter, format panel) reads this at render/handler time so a
 * language switch takes effect without remounting.
 */
export function blockTypeLabel(type: ConvertibleBlockType): string {
  return tEditor(`blockType.${type}`)
}

/**
 * @deprecated Static zh snapshot kept for external consumers; reads at module
 * load are not language-reactive. Use `blockTypeLabel(type)` instead.
 */
export const BLOCK_TYPE_LABELS: Record<ConvertibleBlockType, string> = {
  sceneHeading: '场次',
  characterCue: '角色',
  action: '动作',
  dialogue: '台词',
  parenthetical: '括注',
  transition: '转场',
  subtitle: '字幕',
  note: '旁注',
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    convertBlocksToFormat: {
      /** Convert every block touched by the selection to `target`. */
      convertBlocksToFormat: (target: ConvertibleBlockType) => ReturnType
    }
  }
}

/**
 * Block text with inline character/prop mentions resolved to their display
 * names (unknown character ids render as 「未知角色」, matching the tag view;
 * prop names prefer the dictionary and fall back to the atom's name snapshot).
 *
 * A linked character cue is resolved the same way: its name lives in the
 * dictionary, so the stored raw text may be stale after a rename/deletion. An
 * unlinked cue (`characterId === null`) keeps its raw text.
 */
export function resolvedBlockText(
  node: PMNode,
  dictionary?: EntityDictionary,
): string {
  if (node.type.name === 'characterCue') {
    const characterId = node.attrs.characterId as CharacterId | null
    return characterId ? resolveCharacterName(dictionary, characterId) : node.textContent
  }
  let text = ''
  node.forEach((child) => {
    if (child.isText) {
      text += child.text
    } else if (child.type.name === 'characterMention') {
      text += resolveCharacterName(dictionary, child.attrs.characterId as CharacterId)
    } else if (child.type.name === 'propMention') {
      text += resolvePropName(
        dictionary,
        child.attrs.propId as PropId,
        (child.attrs.name as string | undefined) ?? '',
      )
    }
  })
  return text
}

const STRUCTURED_TYPES = new Set(['sceneHeading', 'characterCue'])

/**
 * Build the replacement node converting `node` to `target`. Returns null when
 * the block already has the target type (nothing to do).
 */
export function buildConvertedNode(
  node: PMNode,
  target: ConvertibleBlockType,
  dictionary?: EntityDictionary,
): PMNode | null {
  if (node.type.name === target) return null
  const schema = node.type.schema
  // 源块可能没有 blockId(粘贴/拖入的块走 schema 默认 null):转换必须补发,
  // 否则产出缺稳定 id 的结构化块(线上事故:sceneHeading 无 blockId,导出即炸)。
  const blockId = (node.attrs.blockId as string | null) ?? createId('block')
  const targetType = schema.nodes[target]
  if (!targetType) return null

  if (target === 'sceneHeading') {
    const text = resolvedBlockText(node, dictionary)
    const parsed = parseHeadingFields(text)
    // Unparseable text is not a heading: start from a blank heading instead
    // of stuffing prose into the structured fields.
    if (!parsed) {
      return targetType.create({
        blockId,
        sceneId: createId('scene'),
        intExt: 'INT',
        setId: null,
        timeOfDay: '',
        omitted: false,
      })
    }
    const setId = parsed.set
      ? (dictionary?.getSets().find((entry) => entry.name === parsed.set)?.id ?? null)
      : null
    return targetType.create(
      {
        blockId,
        sceneId: createId('scene'),
        intExt: parsed.intExt,
        setId,
        timeOfDay: parsed.timeOfDay,
        omitted: false,
      },
      [schema.text(text)],
    )
  }

  if (target === 'characterCue') {
    const text = resolvedBlockText(node, dictionary)
    const name = text.trim()
    const characterId = name
      ? (dictionary?.getCharacters().find((entry) => entry.name === name)?.id ?? null)
      : null
    // Only a dictionary-matched name is a real cue; anything else (action
    // prose, dialogue, …) converts to a blank cue.
    if (!characterId) return targetType.create({ blockId, characterId: null })
    return targetType.create({ blockId, characterId }, [schema.text(text)])
  }

  // Prose target: structured sources degrade to their raw text; prose sources
  // keep their content (mention atoms included) untouched.
  const content = STRUCTURED_TYPES.has(node.type.name)
    ? (() => {
        const text = resolvedBlockText(node, dictionary)
        return text ? [schema.text(text)] : null
      })()
    : node.content
  const attrs =
    target === 'note'
      ? { blockId, visibility: (node.attrs.visibility as string | undefined) ?? 'normal' }
      : { blockId }
  return targetType.create(attrs, content)
}

/** Top-level blocks intersecting the [from, to] range, in document order. */
export function blocksInRange(
  doc: PMNode,
  from: number,
  to: number,
): { pos: number; node: PMNode }[] {
  const blocks: { pos: number; node: PMNode }[] = []
  doc.forEach((child, offset) => {
    if (offset + child.nodeSize > from && offset < to) {
      blocks.push({ pos: offset, node: child })
    }
  })
  return blocks
}

export const BlockConvertExtension = Extension.create({
  name: 'blockConvert',
  addOptions() {
    return { scoped: false }
  },
  addCommands() {
    return {
      convertBlocksToFormat:
        (target: ConvertibleBlockType) =>
        ({ editor, tr, state, dispatch }: CommandProps) => {
          if (this.options.scoped && target === 'sceneHeading') return false
          if (!dispatch) return true
          const dictionary = (
            editor.extensionStorage as unknown as Record<string, { dictionary?: EntityDictionary }>
          ).scriptSessionBridge?.dictionary
          const { from, to } = state.selection
          const blocks = blocksInRange(state.doc, from, to)
          let changed = false
          // Replace in reverse document order so earlier positions stay valid.
          for (let i = blocks.length - 1; i >= 0; i -= 1) {
            const { pos, node } = blocks[i]!
            if (this.options.scoped && node.type.name === 'sceneHeading') continue
            if (!(CONVERTIBLE_BLOCK_TYPES as readonly string[]).includes(node.type.name)) {
              continue
            }
            const replacement = buildConvertedNode(node, target, dictionary)
            if (!replacement) continue
            tr.replaceWith(pos, pos + node.nodeSize, replacement)
            changed = true
          }
          return changed
        },
    }
  },
})
