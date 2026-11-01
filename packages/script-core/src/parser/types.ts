import type { BlockId, IntExt, DramaId } from '../schema.js'

export type ParserInput = {
  dramaId: DramaId
  blockId: BlockId
  sourceVersion: number
  text: string
}

export type ParserSuggestionKind = 'createCharacter' | 'createSceneHeading' | 'createProp'

/**
 * A non-authoritative suggestion produced from free text. It never creates or
 * mutates confirmed data until the user accepts it through `acceptSuggestion`.
 */
export type ParserSuggestion =
  | {
      kind: 'createCharacter'
      suggestionId: string
      dramaId: DramaId
      blockId: BlockId
      sourceVersion: number
      confidence: number
      payload: { name: string }
    }
  | {
      kind: 'createSceneHeading'
      suggestionId: string
      dramaId: DramaId
      blockId: BlockId
      sourceVersion: number
      confidence: number
      payload: { intExt: IntExt; locationName: string; timeOfDay: string }
    }
  | {
      kind: 'createProp'
      suggestionId: string
      dramaId: DramaId
      blockId: BlockId
      sourceVersion: number
      confidence: number
      payload: { name: string }
    }
