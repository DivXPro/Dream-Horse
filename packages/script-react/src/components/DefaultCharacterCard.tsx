import { characterColorHex } from '@dreamloom/script-core'
import type { CharacterCardProps } from '../extensions/character-mention.js'
import { tDomain, tEditor, useScriptLanguage } from '../i18n/index.js'

/**
 * Built-in character hover card, used when the registry has no `characterCard`
 * registration. Renders the dictionary-resolved profile: name, bio, and the
 * fixed profile fields that are set (gender/age/occupation/appearance). The
 * gender label resolves through the label registry (host-injected domain
 * tables, zh fallback). Consumers replace it entirely via
 * `registerScriptComponents({ characterCard })`.
 */
export function DefaultCharacterCard({
  characterId,
  name,
  dictionary,
}: CharacterCardProps) {
  useScriptLanguage()
  const character = dictionary?.getCharacter(characterId)
  const colorHex = character ? characterColorHex(character.color) : undefined
  const profile: [string, string][] = []
  if (character?.gender !== undefined)
    profile.push([tEditor('card.gender'), tDomain.gender(character.gender)])
  if (character?.age !== undefined) profile.push([tEditor('card.age'), String(character.age)])
  if (character?.occupation)
    profile.push([tEditor('card.occupation'), character.occupation])
  if (character?.appearance)
    profile.push([tEditor('card.appearance'), character.appearance])
  return (
    <div className="dl-character-card" data-testid="dl-character-card">
      <div className="dl-character-card-name">
        {colorHex !== undefined && (
          <span className="dl-character-card-dot" style={{ backgroundColor: colorHex }} />
        )}
        {name}
      </div>
      {character?.bio && <p className="dl-character-card-bio">{character.bio}</p>}
      {profile.length > 0 && (
        <dl className="dl-character-card-attrs">
          {profile.map(([key, value]) => (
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
