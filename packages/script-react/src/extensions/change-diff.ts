import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { diffSegments } from './text-diff.js'
import type { BlockChangeSet } from './text-diff.js'

export const CHANGE_DIFF_KEY = new PluginKey<DecorationSet>('dlChangeDiff')

/**
 * `applied` decorates a document that already holds `afterText`.
 * `proposal` decorates a document that still holds `beforeText`: deleted runs
 * are struck through in place and inserted runs are widgets, so a rewrite can
 * be reviewed before anything is written to the document.
 */
export type ChangeDiffMode = 'applied' | 'proposal'

type ChangeDiffMeta =
  | { changes: BlockChangeSet[]; mode: ChangeDiffMode }
  | { clear: true }

type BlockRange = { from: number; to: number; node: ProseMirrorNode }

/** The block node carrying `blockId`, or null when the document has none. */
function findBlock(doc: ProseMirrorNode, blockId: string): BlockRange | null {
  let found: BlockRange | null = null
  doc.descendants((node, pos) => {
    if (found) return false
    if (node.attrs['blockId'] === blockId) {
      found = { from: pos, to: pos + node.nodeSize, node }
      return false
    }
    return true
  })
  return found
}

/**
 * Maps character offsets of a block's plain text onto document positions.
 *
 * Every script block keeps its inline content as direct children starting at
 * `from + 1`, so text runs map 1:1 onto document positions. Inline atoms
 * (character/prop mentions) hold one document position but contribute no
 * character to the block text — `getNodeText` in script-core concatenates only
 * the text runs — so they advance the position without advancing the offset.
 *
 * `side` resolves an offset that falls on a run boundary: `after` picks the
 * run that starts there (a range must not swallow the atoms before it),
 * `before` picks the run that ends there.
 */
function createTextPositionMap(block: BlockRange): {
  positionAt: (offset: number, side: 'before' | 'after') => number
  /** Characters of plain text the block actually holds. */
  textLength: number
} {
  const runs: { charStart: number; length: number; posStart: number }[] = []
  let chars = 0
  let pos = block.from + 1
  block.node.forEach((child) => {
    if (child.isText) {
      const length = child.text?.length ?? 0
      runs.push({ charStart: chars, length, posStart: pos })
      chars += length
      pos += length
    } else {
      pos += child.nodeSize
    }
  })
  const contentEnd = block.to - 1
  const positionAt = (offset: number, side: 'before' | 'after'): number => {
    let startCandidate: number | null = null
    let endCandidate: number | null = null
    for (const run of runs) {
      const local = offset - run.charStart
      if (local < 0) break
      if (local === 0) startCandidate = run.posStart
      if (local === run.length) endCandidate = run.posStart + run.length
      if (local > 0 && local < run.length) return run.posStart + local
    }
    const boundary =
      side === 'after'
        ? (startCandidate ?? endCandidate)
        : (endCandidate ?? startCandidate)
    // An offset past the mapped text clamps to the block's content end instead
    // of producing an invalid range.
    return boundary ?? contentEnd
  }
  return { positionAt, textLength: chars }
}

function deleteWidget(text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = 'dl-diff-delete'
  span.dataset['dlDiff'] = 'delete'
  span.textContent = text
  return span
}

function insertWidget(text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = 'dl-diff-insert dl-diff-insert-widget'
  span.dataset['dlDiff'] = 'insert'
  span.textContent = text
  return span
}

function buildDecorations(
  doc: ProseMirrorNode,
  changes: BlockChangeSet[],
  mode: ChangeDiffMode,
): DecorationSet {
  const decorations: Decoration[] = []
  for (const change of changes) {
    const block = findBlock(doc, change.blockId)
    // A change for a block that is not in the document has no anchor at all:
    // skip it silently (agents propose changes against documents that moved on)
    // rather than throwing out of plugin state or marking the wrong block.
    if (!block) continue
    if (change.kind !== 'update') {
      decorations.push(
        Decoration.node(block.from, block.to, {
          'data-dl-diff-block': change.kind,
          class: change.kind === 'insert' ? 'dl-diff-block-insert' : 'dl-diff-block-delete',
        }),
      )
      if (change.kind === 'delete') {
        decorations.push(
          Decoration.widget(
            block.from + 1,
            () => {
              const span = deleteWidget(change.beforeText)
              span.classList.add('dl-diff-delete-block')
              return span
            },
            { side: -1 },
          ),
        )
      }
      continue
    }
    // An applied change expects `afterText`; a proposal expects `beforeText`.
    // Either way the block's raw text must match exactly or every offset in the
    // diff points somewhere else. A length check alone is blind to a
    // same-length edit, hence the text comparison.
    const expectedText = mode === 'proposal' ? change.beforeText : change.afterText
    if (block.node.textContent !== expectedText) continue
    // Structured blocks (scene heading / character cue / transition) draw their
    // readable text in a formatted overlay whose content is composed from
    // fields, not from the raw text — inline spans would land in the transparent
    // raw layer and nobody would see them. Mark the block so CSS can hide the
    // overlay and let the raw text (which carries these decorations) show.
    decorations.push(
      Decoration.node(block.from, block.to, {
        'data-dl-diff-block': 'update',
        'data-dl-diff-raw': '',
        class: 'dl-diff-block-update',
      }),
    )
    if (mode === 'proposal') {
      const { positionAt, textLength } = createTextPositionMap(block)
      let offset = 0
      for (const segment of diffSegments(change.beforeText, change.afterText)) {
        const start = offset
        if (segment.type !== 'insert') offset += segment.text.length
        if (start > textLength) continue
        if (segment.type === 'insert') {
          decorations.push(
            Decoration.widget(positionAt(start, 'after'), () => insertWidget(segment.text), {
              side: 1,
            }),
          )
          continue
        }
        if (segment.type === 'delete') {
          const from = positionAt(start, 'after')
          const to = positionAt(offset, 'before')
          if (to > from) {
            decorations.push(Decoration.inline(from, to, { class: 'dl-diff-delete' }))
          }
        }
      }
      continue
    }
    // Offsets come from the diff and become positions through the block's own
    // text runs. An offset the block cannot cover means the document text moved
    // on from `afterText` (a stale change) — that segment is dropped instead of
    // being misplaced.
    const { positionAt, textLength } = createTextPositionMap(block)
    let offset = 0
    for (const segment of diffSegments(change.beforeText, change.afterText)) {
      const start = offset
      offset += segment.text.length
      if (segment.type === 'same' || start > textLength) continue
      if (segment.type === 'insert') {
        if (offset > textLength) continue
        const from = positionAt(start, 'after')
        const to = positionAt(offset, 'before')
        // An empty range means the run collapsed: leave it unmarked.
        if (to > from) decorations.push(Decoration.inline(from, to, { class: 'dl-diff-insert' }))
        continue
      }
      decorations.push(
        Decoration.widget(positionAt(start, 'after'), () => deleteWidget(segment.text), {
          side: -1,
        }),
      )
    }
  }
  return DecorationSet.create(doc, decorations)
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    changeDiff: {
      /**
       * Decorate an applied change set or a proposal that has not been written
       * yet; replaces any previous set.
       */
      setChangeDiff: (
        changes: BlockChangeSet[],
        options?: { mode?: ChangeDiffMode },
      ) => ReturnType
      /** Drop every change decoration. */
      clearChangeDiff: () => ReturnType
    }
  }
}

/**
 * Inline decorations for pending agent changes: inserted/changed runs get
 * `.dl-diff-insert`, removed runs render as `.dl-diff-delete` widgets, and a
 * whole-block insert/delete marks the block with `data-dl-diff-block`.
 *
 * Decorations are derived from the transaction meta in `apply` (never stored on
 * the extension), so the plugin state is a pure function of the last
 * `setChangeDiff` plus the document mapping since.
 */
export const ChangeDiffExtension = Extension.create({
  name: 'dlChangeDiff',

  addCommands() {
    return {
      setChangeDiff:
        (changes: BlockChangeSet[], options?: { mode?: ChangeDiffMode }) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(CHANGE_DIFF_KEY, {
              changes,
              mode: options?.mode ?? 'applied',
            } satisfies ChangeDiffMeta)
          }
          return true
        },
      clearChangeDiff:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(CHANGE_DIFF_KEY, { clear: true } satisfies ChangeDiffMeta)
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: CHANGE_DIFF_KEY,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, current) {
            const meta = tr.getMeta(CHANGE_DIFF_KEY) as ChangeDiffMeta | undefined
            if (meta) {
              if ('clear' in meta) return DecorationSet.empty
              return buildDecorations(tr.doc, meta.changes, meta.mode)
            }
            // Any other edit keeps the decorations aligned with the text; ranges
            // the edit invalidated are dropped by the mapping.
            return tr.docChanged ? current.map(tr.mapping, tr.doc) : current
          },
        },
        props: {
          decorations(state: EditorState) {
            return CHANGE_DIFF_KEY.getState(state) ?? null
          },
        },
      }),
    ]
  },
})
