import type { CharacterCardProps } from '@dreamloom/script-react'

/**
 * Playground demo of the injected character hover card. The core package only
 * provides the popover mechanics (see `characterCard` in the script
 * component registry); the card's content and look are consumer-owned — this
 * is the consumer side.
 */
export function PlaygroundCharacterCard({
  characterId,
  name,
  dictionary,
}: CharacterCardProps) {
  const character = dictionary?.getCharacter(characterId)
  const attributes = Object.entries(character?.attributes ?? {})
  return (
    <div className="pg-character-card" data-testid="pg-character-card">
      <div className="pg-character-card-name">{name}</div>
      {character?.bio && <p className="pg-character-card-bio">{character.bio}</p>}
      {attributes.length > 0 && (
        <dl className="pg-character-card-attrs">
          {attributes.map(([key, value]) => (
            <div key={key} className="pg-character-card-attr">
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
