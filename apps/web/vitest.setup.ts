import { configure } from '@testing-library/react'

// 慢速 CI(macOS x64)上流式首字可能超过 RTL 默认 1s;统一放宽异步查询等待,
// 避免 findBy*/waitFor 在业务成功前先超时。
configure({ asyncUtilTimeout: 5_000 })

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

// 组件文案一律经 i18next t() 渲染;测试环境钉 zh-CN(与 i18n 批次测试的
// localStorage preset 约定一致),断言中文的既有用例无需各自初始化。
// node 环境的用例(boot.test.ts 等)没有 localStorage,跳过全局初始化。
if (typeof localStorage !== 'undefined') {
  localStorage.setItem('dreamloom-language', 'zh-CN')
  const { initI18n } = await import('./src/i18n/index.js')
  await initI18n()
}
