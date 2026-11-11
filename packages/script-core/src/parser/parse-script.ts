import { createCharacterAndAssignCue, createScene } from '../commands.js'
import type { CommandResult } from '../commands.js'
import type { EntityDictionary } from '../entity-dictionary.js'
import { createId, pickCharacterColor } from '../schema.js'
import type { IntExt, PropId } from '../schema.js'
import type { DramaSession } from '../drama.js'
import type { DramaStore } from '../storage/indexeddb-store.js'
import type { ParserInput, ParserSuggestion } from './types.js'

// ─── Pure parsing ────────────────────────────────────────────────────────────
//
// Recognizes exactly three conservative patterns and returns only suggestions:
//   - a CJK/uppercase-Latin cue line followed by dialogue        → createCharacter (0.9)
//   - 内景|外景|内外景 + location + time                          → createSceneHeading (0.85)
//   - a bracketed all-caps prop marker                           → createProp (0.7)
// Prose and other free text produce nothing.
// The heading's location group is greedy: a location may contain its own
// separator (a sub-location like "白宫 - 主卧室"), so the split lands at the
// LAST separator, leaving the trailing time of day.

const CUE_LINE = /^[\p{Script=Han}A-Za-z\s（）()：:]+$/u
const CUE_NAME = /^[\p{Script=Han}A-Z\s]+$/u
const SCENE_HEADING = /^(内景|外景|内外景|外内景)[.．。\s]*(.+)[\s]*[-－—/／][\s]*(.+)$/
const PROP_MARKER = /^\[([\p{Script=Han}A-Z\s]+)\]$/u

export function parseScript(input: ParserInput): ParserSuggestion[] {
  const suggestions: ParserSuggestion[] = []
  const lines = input.text.split('\n').map((line) => line.trim())

  const characterName = detectCharacterCue(lines)
  if (characterName) {
    suggestions.push({
      kind: 'createCharacter',
      suggestionId: createId('suggestion'),
      dramaId: input.dramaId,
      blockId: input.blockId,
      sourceVersion: input.sourceVersion,
      confidence: 0.9,
      payload: { name: characterName },
    })
  }

  const heading = detectSceneHeading(input.text)
  if (heading) {
    suggestions.push({
      kind: 'createSceneHeading',
      suggestionId: createId('suggestion'),
      dramaId: input.dramaId,
      blockId: input.blockId,
      sourceVersion: input.sourceVersion,
      confidence: 0.85,
      payload: heading,
    })
  }

  const propName = detectProp(input.text)
  if (propName) {
    suggestions.push({
      kind: 'createProp',
      suggestionId: createId('suggestion'),
      dramaId: input.dramaId,
      blockId: input.blockId,
      sourceVersion: input.sourceVersion,
      confidence: 0.7,
      payload: { name: propName },
    })
  }

  return suggestions
}

function detectCharacterCue(lines: string[]): string | null {
  if (lines.length < 2) return null
  const cue = lines[0]
  if (!cue || !CUE_LINE.test(cue)) return null
  const name = cue.replace(/[（(].*$/, '').replace(/[：:]+$/, '').trim()
  if (!name || !CUE_NAME.test(name)) return null
  return name
}

function detectSceneHeading(
  text: string,
): { intExt: IntExt; locationName: string; timeOfDay: string } | null {
  const match = SCENE_HEADING.exec(text.trim())
  if (!match) return null
  const intExt =
    match[1] === '外景'
      ? 'EXT'
      : match[1] === '内外景'
        ? 'INT_EXT'
        : match[1] === '外内景'
          ? 'EXT_INT'
          : 'INT'
  const locationName = match[2]?.trim() ?? ''
  const timeOfDay = match[3]?.trim() ?? ''
  if (!locationName || !timeOfDay) return null
  return { intExt, locationName, timeOfDay }
}

function detectProp(text: string): string | null {
  const line = text.trim()
  if (!line.includes('\n')) {
    const match = PROP_MARKER.exec(line)
    if (match?.[1]) return match[1].trim()
  }
  return null
}

// ─── Parser client ───────────────────────────────────────────────────────────
//
// Runs the pure parser, filters out suggestions that duplicate confirmed
// entities, and persists unaccepted suggestions through the drama store.

export class ParserClient {
  constructor(
    private readonly session: DramaSession,
    private readonly dictionary: EntityDictionary,
    private readonly store: DramaStore,
  ) {}

  async parseBlock(blockId: string, text: string): Promise<ParserSuggestion[]> {
    const sourceVersion = this.session.getBlockVersion(blockId)
    const raw = parseScript({
      dramaId: this.session.dramaId,
      blockId: blockId as ParserSuggestion['blockId'],
      sourceVersion,
      text,
    })
    const suggestions = raw.filter((suggestion) => !this.isDuplicate(suggestion))
    for (const suggestion of suggestions) {
      await this.store.putSuggestion({
        dramaId: suggestion.dramaId,
        blockId: suggestion.blockId,
        payload: suggestion,
        sourceVersion: suggestion.sourceVersion,
      })
    }
    return suggestions
  }

  /** Returns suggestions whose source block is unchanged and non-duplicate. */
  async listSuggestions(): Promise<ParserSuggestion[]> {
    const rows = await this.store.getSuggestions(this.session.dramaId)
    const active: ParserSuggestion[] = []
    for (const row of rows) {
      const suggestion = row.payload as ParserSuggestion
      if (this.session.getBlockVersion(suggestion.blockId) !== suggestion.sourceVersion) {
        continue // stale: the source text changed since the suggestion was made
      }
      if (this.isDuplicate(suggestion)) continue
      active.push(suggestion)
    }
    return active
  }

  private isDuplicate(suggestion: ParserSuggestion): boolean {
    if (suggestion.kind === 'createCharacter') {
      return this.dictionary.getCharacters().some((item) => item.name === suggestion.payload.name)
    }
    if (suggestion.kind === 'createProp') {
      return this.dictionary.getProps().some((item) => item.name === suggestion.payload.name)
    }
    if (suggestion.kind === 'createSceneHeading') {
      return this.session.getBlockNodeName(suggestion.blockId) === 'sceneHeading'
    }
    return false
  }
}

// ─── Acceptance / rejection ──────────────────────────────────────────────────

/**
 * Convert an accepted suggestion into its atomic domain command. The stored
 * suggestion is deleted only after the command succeeds.
 */
export async function acceptSuggestion(
  session: DramaSession,
  dictionary: EntityDictionary,
  suggestion: ParserSuggestion,
  store: DramaStore,
): Promise<CommandResult<string | undefined>> {
  let result: CommandResult<string | undefined>

  switch (suggestion.kind) {
    case 'createCharacter':
      result = createCharacterAndAssignCue(session, dictionary, {
        blockId: suggestion.blockId,
        name: suggestion.payload.name,
        color: pickCharacterColor(dictionary.getCharacters().map((c) => c.color)),
      })
      break
    case 'createProp': {
      const id = createId('prop') as PropId
      dictionary.upsertProp({
        id,
        name: suggestion.payload.name,
        createdAt: Date.now(),
      })
      result = { ok: true, value: id }
      break
    }
    case 'createSceneHeading': {
      const episodeId = session.getBlockEpisode(suggestion.blockId)
      if (!episodeId) {
        result = { ok: false, code: 'NOT_FOUND' }
        break
      }
      const currentScene = session.getSceneContainingBlock(dictionary, suggestion.blockId)
      const heading = {
        intExt: suggestion.payload.intExt,
        timeOfDay: suggestion.payload.timeOfDay,
        text: session.getBlockText(suggestion.blockId) ?? '',
      }
      result = currentScene
        ? createScene(session, { episodeId, afterSceneId: currentScene.sceneId, heading })
        : createScene(session, { episodeId, heading })
      break
    }
  }

  if (result.ok) {
    await store.deleteSuggestion(suggestion.dramaId, suggestion.blockId)
  }
  return result
}

/** Remove a pending suggestion by its stable suggestion ID. */
export async function rejectSuggestion(
  dramaId: string,
  suggestionId: string,
  store: DramaStore,
): Promise<void> {
  const rows = await store.getSuggestions(dramaId)
  const row = rows.find((item) => (item.payload as ParserSuggestion).suggestionId === suggestionId)
  if (row) {
    await store.deleteSuggestion(dramaId, row.blockId)
  }
}
