import type { SelectionSnapshot } from '@dreamloom/script-react'
import type { AgentPromptRequest } from './prompt-request.js'

/**
 * Where the selection starts, in the block-text offsets the editor reports.
 * Only the starting block is anchored: a cross-block selection reports
 * `from`/`to` for that block alone (`SelectionSnapshot`), while `preview`
 * carries the rest of the selected text.
 */
export type SelectionRef = { blockId: string; from: number; to: number }

/** What rides along with the message as `data-selection`. */
export type SelectionReference = {
  episodeId: string
  anchors: SelectionRef[]
  preview: string
}

/**
 * Used when the user opens the composer and sends without typing anything:
 * they asked to edit the selection with AI, the instruction itself is still
 * theirs to add in the PI panel.
 */
export const DEFAULT_SELECTION_INSTRUCTION = '按剧本写作规范改写选中的内容。'

/**
 * Turn a selection plus the user's own instruction into the prompt the PI panel
 * sends. The instruction (or the default) and the quoted selection go into the
 * message text so the model sees them even if it ignores the data part; the
 * anchors ride in `data-selection` and reach the server as `data-selection`
 * parts of the same user message.
 */
export function buildSelectionPrompt(
  snapshot: SelectionSnapshot,
  episodeId: string,
  instruction: string,
): AgentPromptRequest {
  const trimmed = instruction.trim()
  const text = trimmed === '' ? DEFAULT_SELECTION_INSTRUCTION : trimmed
  const reference: SelectionReference = {
    episodeId,
    anchors: [{ blockId: snapshot.blockId, from: snapshot.from, to: snapshot.to }],
    preview: snapshot.text,
  }
  return {
    text: `${text}\n\n选中内容:\n「${snapshot.text}」`,
    data: { selection: reference },
  }
}
