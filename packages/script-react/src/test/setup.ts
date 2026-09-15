import '@testing-library/jest-dom/vitest'

// jsdom 26 has no geometry APIs (elementFromPoint / caretRangeFromPoint /
// caretPositionFromPoint are all undefined). ProseMirror's mousedown handler
// calls `document.elementFromPoint` unconditionally via posAtCoords, so any
// mousedown it actually handles crashes the test run with an uncaught
// TypeError. Overlay node views (scene heading / character cue) deliberately
// let mousedown default proceed — that is what makes their text
// mouse-selectable — so PM's handler runs for those presses. Returning null is
// enough: posAtCoords then walks its bounding-rect fallback and yields no
// position, and the handler returns early.
if (typeof document.elementFromPoint !== 'function') {
  document.elementFromPoint = () => null
}
