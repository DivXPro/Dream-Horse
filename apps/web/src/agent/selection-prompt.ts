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
 * How much selected text rides along as the quote. The server injects it into
 * the anchor line the model reads; a long selection is truncated rather than
 * shipped whole (the agent can read the script for the rest).
 */
export const MAX_PREVIEW_CHARS = 2000

/** What rides along with the message as `data-selection`. */
export type SelectionReference = {
  episodeId: string
  /** Starting block's type, so the sent card shows the same chip as the pending one. */
  blockType: string
  anchors: SelectionRef[]
  preview: string
}

/**
 * Used when the user opens the composer and sends without typing anything:
 * they asked to edit the selection with AI, the instruction itself is still
 * theirs to add in the PI panel.
 */
export const DEFAULT_SELECTION_INSTRUCTION = '按剧本写作规范改写选中的内容。'

export function buildSelectionReference(snapshot: SelectionSnapshot, episodeId: string): SelectionReference {
  return {
    episodeId,
    blockType: snapshot.blockType,
    anchors: (snapshot.anchors.length > 0
      ? snapshot.anchors
      : [{ blockId: snapshot.blockId, from: snapshot.from, to: snapshot.to }]
    ).slice(0, MAX_SELECTION_REFS),
    preview: snapshot.text.slice(0, MAX_PREVIEW_CHARS),
  }
}

/**
 * Turn a selection plus the user's own instruction into the prompt the PI panel
 * sends. The message text is the instruction alone — the user's own words, not
 * a quote of the script: the selection reaches the model through the anchor
 * line the server injects from the `data-selection` part of the same message.
 */
export function buildSelectionPrompt(
  snapshot: SelectionSnapshot,
  episodeId: string,
  instruction: string,
): AgentPromptRequest {
  const trimmed = instruction.trim()
  const text = trimmed === '' ? DEFAULT_SELECTION_INSTRUCTION : trimmed
  return {
    text,
    data: { selection: buildSelectionReference(snapshot, episodeId) },
  }
}
