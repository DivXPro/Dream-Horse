export type PlannerNoteKind = 'degraded' | 'missing-ref' | 'no-ref-support' | 'stale-asset'

/** Recognize planner notes emitted in either supported request locale. */
export function noteKind(note: string | undefined): PlannerNoteKind | undefined {
  if (!note) return undefined
  // More specific kinds precede broad fallback/missing-reference markers.
  if (/失效素材|stale assets?/i.test(note)) return 'stale-asset'
  if (/不支持参考图|does not support reference images/i.test(note)) return 'no-ref-support'
  if (/缺少参考图|missing reference images/i.test(note)) return 'missing-ref'
  if (/规划降级|planning fallback/i.test(note)) return 'degraded'
  return undefined
}
