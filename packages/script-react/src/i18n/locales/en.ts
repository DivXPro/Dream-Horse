import type { zhCN } from './zh-CN.js'

/**
 * English editor chrome. Mirrors the zh-CN dictionary's shape exactly (the
 * `typeof zhCN` constraint); zh-CN remains the fallback for any key a future
 * edit adds here only on one side.
 */
export const en: typeof zhCN = {
  blockType: {
    sceneHeading: 'Scene heading',
    characterCue: 'Character',
    action: 'Action',
    dialogue: 'Dialogue',
    parenthetical: 'Parenthetical',
    transition: 'Transition',
    subtitle: 'Subtitle',
    note: 'Note',
  },
  placeholder: {
    action: 'Describe the visuals — Tab switches format',
    dialogue: 'Let the character speak — Tab switches format',
    parenthetical: 'Add a delivery note — Tab switches format',
    subtitle: 'Type the on-screen text — Tab switches format',
    note: 'Leave a writing note — Tab switches format',
  },
  mention: {
    category: {
      all: 'All',
      character: 'Characters',
      prop: 'Props',
    },
    queryAria: 'Current search query',
    tabsAria: 'Entity categories',
    resultsAria: 'Entity list',
    noMatch: 'No matches — press Enter to keep the text',
    createProp: (query: string) => `Create prop "${query}"`,
    footer: '↑↓ Select · Enter insert · Tab switch category · Esc close',
  },
  heading: {
    numberAria: {
      omitted: (numberText: string) => `${numberText} (OMITTED) — click to restore`,
      normal: (numberText: string) => `Scene ${numberText} — click to mark OMITTED`,
    },
    number: {
      mark: 'Mark OMITTED',
      unmark: 'Unmark OMITTED',
    },
    intExt: {
      aria: 'Interior/Exterior',
      placeholder: 'Int/Ext',
      int: 'INT',
      ext: 'EXT',
      intExt: 'INT/EXT',
      extInt: 'EXT/INT',
    },
    location: {
      placeholder: 'Location',
    },
    time: {
      aria: 'Time of day',
      placeholder: 'Time',
    },
    timeOfDay: {
      day: 'DAY',
      night: 'NIGHT',
      dusk: 'DUSK',
      dawn: 'DAWN',
      morning: 'MORNING',
      afternoon: 'AFTERNOON',
      noon: 'NOON',
      evening: 'EVENING',
      midnight: 'MIDNIGHT',
      lateNight: 'LATE NIGHT',
      continuous: 'CONTINUOUS',
      later: 'LATER',
      momentsLater: 'MOMENTS LATER',
      sameTime: 'SAME TIME',
    },
  },
  transition: {
    typeAria: 'Transition type',
    placeholder: 'Transition',
  },
  cue: {
    fallback: 'Character',
  },
  combobox: {
    location: {
      aria: 'Location',
      searchAria: 'Search locations',
    },
    character: {
      aria: 'Character',
      searchAria: 'Search characters',
    },
    noMatch: 'No matching entries',
    create: (name: string) => `Create "${name}"`,
  },
  card: {
    gender: 'Gender',
    age: 'Age',
    occupation: 'Occupation/Role',
    appearance: 'Appearance',
  },
  dragHandle: {
    reorder: 'Drag to reorder',
    chooseType: (label: string) => `Choose format: ${label}`,
  },
  selection: {
    barAria: 'Actions for the selected text',
    rewrite: 'Rewrite',
    rewriteAria: 'Rewrite options',
    promptPlaceholder: 'Describe edits…',
    promptAria: 'Describe how to edit the selected text',
    send: 'Send edit instruction',
    more: 'More rewrite actions',
    toneGroup: 'Tone',
    polish: 'Polish',
    tighten: 'Tighten',
    expand: 'Expand',
    tone: 'Tone',
    translate: 'Translate',
    custom: 'Edit with AI',
    close: 'Close',
    tonePreset: {
      restrained: 'More restrained',
      intense: 'More intense',
      colloquial: 'More colloquial',
      literary: 'More literary',
    },
  },
}
