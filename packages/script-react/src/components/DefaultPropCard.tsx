import type { PropCardProps } from '../extensions/prop-mention.js'

/**
 * Built-in prop hover card, used when the registry has no `propCard`
 * registration. Renders the dictionary-resolved profile: name, category and
 * description. Consumers replace it entirely via
 * `registerScriptComponents({ propCard })`.
 */
export function DefaultPropCard({ propId, name, dictionary }: PropCardProps) {
  const prop = dictionary?.getProp(propId)
  return (
    <div className="dl-prop-card" data-testid="dl-prop-card">
      <div className="dl-prop-card-name">{name}</div>
      {prop?.category !== undefined && prop.category !== '' && (
        <div className="dl-prop-card-meta">{prop.category}</div>
      )}
      {prop?.description !== undefined && prop.description !== '' && (
        <p className="dl-prop-card-desc">{prop.description}</p>
      )}
    </div>
  )
}
