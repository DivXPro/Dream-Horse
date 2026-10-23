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

// jsdom lacks matchMedia, which sonner's <Toaster> queries on mount.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
}

// jsdom lacks ResizeObserver, which the motion sliders (and future beUI
// components) measure themselves with. A no-op stub keeps them renderable;
// layout-dependent behaviour is not exercised in tests anyway.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// jsdom lacks PointerEvent. Base UI's switch/checkbox/radio re-dispatch a
// constructed PointerEvent('click') onto their hidden input on toggle;
// without this alias the handler throws and the toggle never happens.
if (typeof window !== 'undefined' && typeof window.PointerEvent === 'undefined') {
  window.PointerEvent = window.MouseEvent as unknown as typeof PointerEvent
}
