import type { zhCN } from './zh-CN.js'

// `typeof zhCN` keeps en key-complete at compile time; zh-CN is the single
// type source for all locale bundles.
export const en: typeof zhCN = {
  common: {
    loading: 'Loading…',
    error: 'Operation failed',
    retry: 'Retry',
    cancel: 'Cancel',
    save: 'Save',
    delete: 'Delete',
    confirm: 'Confirm',
  },
  shell: {
    nav: {
      dramasSection: 'Dramas',
      dramas: 'Drama Library',
      media: 'Media',
      stage: '3D Scenes',
      modules: 'Drama module navigation',
      backToDramas: 'Back to all dramas',
      script: 'Writing',
      characters: 'Characters',
      locations: 'Locations',
      props: 'Props',
      worldview: 'Worldview',
      production: 'Production',
    },
    loading: {
      editor: 'Loading editor…',
    },
    dramas: {
      select: 'Select a drama',
      switch: 'Switch drama',
      create: 'New drama',
      viewAll: 'View all dramas',
      listLoadFailed: 'Failed to load the drama list',
      createFailed: 'Failed to create the drama',
      renameFailed: 'Failed to rename the drama',
      deleteFailed: 'Failed to delete the drama',
    },
    error: {
      dramaNotFound: {
        title: 'Drama not found',
        detail: 'It may have been deleted, or the ID in the link is incomplete.',
      },
      snapshotInvalid: {
        title: 'Drama data cannot be parsed',
        detail: 'The save format is invalid (old version or corrupted); back it up before repairing.',
      },
      serviceUnreachable: {
        title: 'Cannot connect to the service',
        detail: 'Make sure the local service is running (pnpm dev); you can retry once it is up.',
      },
      bootFailed: {
        title: 'Failed to load the drama',
        detail: 'Make sure the local service is running; if it is, check the console logs.',
      },
      stageNotFound: '3D scene not found',
      backToStageLibrary: 'Back to the global scene library',
    },
    account: {
      menuLabel: '{{name}} account menu',
      signedIn: 'Signed in',
      usage: 'Usage',
      appearance: 'Appearance',
      theme: {
        light: 'Light',
        dark: 'Dark',
        system: 'System',
      },
      help: 'Help',
      signOut: 'Sign out',
    },
  },
  account: {
    localUser: 'Local User',
    localPlan: 'Local',
  },
  settings: {
    title: 'Settings',
    subtitle: 'API configuration for the Agent LLM, image generation, and video generation services. Changes save automatically; keys are write-only.',
    language: {
      title: 'Language',
      options: {
        zhCN: 'Simplified Chinese',
        en: 'English',
      },
    },
    modules: {
      agentLlm: 'Agent LLM',
      imageGen: 'Image Generation',
      videoGen: 'Video Generation',
    },
    fields: {
      defaultProvider: 'Default provider',
      unselected: 'Not selected',
      publicBaseUrl: 'Public asset URL',
      publicBaseUrlHint: 'Used when the vendor needs to fetch assets such as video references or voice samples; leave empty when images/audio can be inlined.',
      model: 'Model',
    },
    provider: {
      enable: 'Enable {{label}}',
      notConfigured: '(Not configured)',
      keyHint: {
        fromSettings: 'Configured (from settings); enter a new key to replace',
        fromEnv: 'Configured (env {{names}}); enter a new key to override',
        empty: 'Not configured; saves automatically once entered',
      },
      keyNote: 'Saved keys are never displayed; enter a new key to replace, or clear the input (select all + delete, or backspace) to remove it.',
      status: {
        disabled: 'Disabled',
        enabled: 'Enabled',
        keyConfigured: 'Key configured',
        unconfigured: 'Not configured',
      },
    },
    save: {
      saving: 'Saving…',
      failed: 'Save failed',
      pending: 'Waiting to save…',
      saved: 'All changes saved',
    },
    actions: {
      reload: 'Reload',
    },
    loading: 'Loading settings…',
    about: {
      title: 'About',
      description: 'DreamLoom version information',
      version: 'Version',
      dev: 'Dev',
      runtime: 'Runtime',
      desktop: 'Desktop',
      web: 'Web',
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
