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
  gender: {
    male: 'Male',
    female: 'Female',
    other: 'Other',
  },
  transition: {
    desc: {
      cutTo: 'Cut straight to the next shot — the standard transition',
      dissolveTo: 'The previous shot fades out as the next one fades in, overlapping',
      fadeIn: 'The image gradually emerges from black, often used for openings',
      fadeOut: 'The image gradually fades away to black, often used for endings',
      fadeToBlack: 'Fades to full black, then cuts into the next scene',
      jumpCut: 'Skips the intervening time within the same scene',
      wipe: 'The new image sweeps across and replaces the old one',
      matchCut: 'Links shots through a matching shape or movement',
      smashCut: 'Abruptly cuts, with no setup, to a strongly contrasting shot',
    },
  },
}
