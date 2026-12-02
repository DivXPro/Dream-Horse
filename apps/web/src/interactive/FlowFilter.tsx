import { BezierCurve } from '@phosphor-icons/react'
import type { InteractiveFlow } from '@dreamloom/script-core'
import {
  ALL_ENTITY_SCOPES,
  EntityScopeFilter,
} from '../components/EntityScopeFilter.js'
import { useInteractiveLabels } from './interactive-labels.js'

export const ALL_FLOWS = ALL_ENTITY_SCOPES
export type FlowFilterValue = string | typeof ALL_FLOWS

/** Entity-index filter for interactive films: each story flow owns scene nodes. */
export function FlowFilter({
  flows,
  value,
  onValueChange,
}: {
  flows: readonly Pick<InteractiveFlow, 'id' | 'name'>[]
  value: FlowFilterValue
  onValueChange: (value: FlowFilterValue) => void
}) {
  const labels = useInteractiveLabels()
  return (
    <EntityScopeFilter
      label={labels.filterByFlow}
      allLabel={labels.allFlows}
      icon={BezierCurve}
      options={flows.map((flow) => ({ id: flow.id, title: flow.name }))}
      value={value}
      onValueChange={onValueChange}
    />
  )
}
