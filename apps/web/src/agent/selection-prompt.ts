import type { SelectionSnapshot } from '@dreamloom/script-react'
import type { AgentPromptRequest } from './prompt-request.js'

/** One covered block, in the block-text offsets the editor reports. */
export type SelectionRef = { blockId: string; from: number; to: number }

/**
 * How many anchors we forward. The server schema accepts at most this many;
 * past it the agent falls back to reading the script, which beats an anchor
 * list that the server silently drops wholesale.
 */
export const MAX_SELECTION_REFS = 8

/**
 * How much selected text rides along as the quote. The full selection is
 * already in the message text; this copy only helps the model locate the
 * anchor, so a long selection is truncated rather than shipped twice.
 */
export const MAX_PREVIEW_CHARS = 2000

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
    anchors: (snapshot.anchors.length > 0
      ? snapshot.anchors
      : [{ blockId: snapshot.blockId, from: snapshot.from, to: snapshot.to }]
    ).slice(0, MAX_SELECTION_REFS),
    preview: snapshot.text.slice(0, MAX_PREVIEW_CHARS),
  }
  return {
    text: `${text}\n\n选中内容:\n「${snapshot.text}」`,
    data: { selection: reference },
  }
}
