// jsdom polyfills for ProseMirror coordinate queries used by Tiptap.
// Without these, EditorView.scrollToSelection throws
// "target.getClientRects is not a function" when tests focus the editor.
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function () {
    return Object.setPrototypeOf([], DOMRectList.prototype)
  }
  Range.prototype.getBoundingClientRect = function () {
    return new DOMRect(0, 0, 0, 0)
  }
}
