import type { CharacterCardProps } from '../extensions/character-mention.js'

/**
 * Built-in character hover card, used when the registry has no `characterCard`
 * registration. Renders the dictionary-resolved profile: name, bio, and any
 * attribute rows. Consumers replace it entirely via
 * `registerScriptComponents({ characterCard })`.
 */
export function DefaultCharacterCard({
  characterId,
  name,
  dictionary,
}: CharacterCardProps) {
  const character = dictionary?.getCharacter(characterId)
  const attributes = Object.entries(character?.attributes ?? {})
  return (
    <div className="dl-character-card" data-testid="dl-character-card">
      <div className="dl-character-card-name">{name}</div>
      {character?.bio && <p className="dl-character-card-bio">{character.bio}</p>}
      {attributes.length > 0 && (
        <dl className="dl-character-card-attrs">
          {attributes.map(([key, value]) => (
            <div key={key} className="dl-character-card-attr">
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
