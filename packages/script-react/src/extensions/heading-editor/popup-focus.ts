/**
 * The option popups (Base UI Select/Combobox) portal to document.body, so a
 * plain wrapper `contains` check would read focus moving into a popup as the
 * focus leaving the node view. Treat focus landing inside an open option
 * popup — or the scene-number OMITTED menu — as internal to the editing
 * session.
 */
export function isInternalFocusTarget(
  wrapper: HTMLElement,
  target: EventTarget | null,
): boolean {
  if (!(target instanceof Node)) return false
  if (wrapper.contains(target)) return true
  return (
    target instanceof Element &&
    (target.closest('.dl-option-popup') !== null ||
      target.closest('.dl-scene-no-popup') !== null)
  )
}
