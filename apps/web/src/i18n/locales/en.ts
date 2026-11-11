import type { zhCN } from './zh-CN.js'

// `typeof zhCN` keeps en key-complete at compile time; zh-CN is the single
// type source for all locale bundles.
export const en: typeof zhCN = {
  settings: {
    language: {
      title: 'Language',
      options: {
        zhCN: 'Simplified Chinese',
        en: 'English',
      },
    },
  },
  aria: {
    changeLanguage: 'Change language',
  },
}
