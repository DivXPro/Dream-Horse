// jsdom polyfills for ProseMirror coordinate queries used by Tiptap.
// Without these, EditorView.scrollToSelection throws
// "target.getClientRects is not a function" when tests focus the editor.
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function () {
    // jsdom does not define DOMRectList; an empty array-like satisfies ProseMirror.
    return Object.setPrototypeOf(
      [],
      (globalThis as { DOMRectList?: typeof DOMRectList }).DOMRectList?.prototype ??
        Array.prototype,
    ) as DOMRectList
  }
  Range.prototype.getBoundingClientRect = function () {
    return new DOMRect(0, 0, 0, 0)
  }
}
