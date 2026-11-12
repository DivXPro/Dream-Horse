import { CHARACTER_GENDER_OPTIONS, TRANSITION_KINDS } from '@dreamloom/script-core'
import type { CharacterGender, TransitionKind } from '@dreamloom/script-core'
import { registerScriptLabels, setScriptLanguage } from '@dreamloom/script-react'
import type { AppLanguage } from './i18n/index.js'
import { SUPPORTED_LOCALES, getI18n } from './i18n/index.js'

/**
 * Host-side composition of the script package's domain enum labels
 * (character gender, transition descriptions): the script-core enum tables
 * carry `labelKey`/`descKey` dot-paths into the web locale bundles, resolved
 * here per supported language and pushed into the script-react registry via
 * `registerScriptLabels`. Must run after `initI18n()`; main.tsx calls it in
 * bootstrap. Lives in its own module (not main.tsx) so tests can import it
 * without pulling in the app's CSS entry imports.
 */
export function registerHostScriptLabels(): void {
  const i18n = getI18n()
  const domainLabels = (language: AppLanguage) => {
    const t = i18n.getFixedT(language)
    return {
      gender: Object.fromEntries(
        CHARACTER_GENDER_OPTIONS.map((option) => [option.value, t(option.labelKey)]),
      ) as Record<CharacterGender, string>,
      transitionDesc: Object.fromEntries(
        TRANSITION_KINDS.map((entry) => [entry.kind, t(entry.descKey)]),
      ) as Record<TransitionKind, string>,
    }
  }
  // Every supported UI language must hand the editor its domain tables: the
  // registry is keyed by language, so a missing entry silently falls back to
  // the package's static Chinese tables.
  registerScriptLabels(
    Object.fromEntries(SUPPORTED_LOCALES.map((language) => [language, domainLabels(language)])) as Record<
      AppLanguage,
      ReturnType<typeof domainLabels>
    >,
  )
  // Initial detection does not fire languageChanged, so sync the starting
  // language explicitly (a stored 'en' preference would otherwise leave the
  // editor package on its zh-CN default until the next manual switch).
  setScriptLanguage(i18n.language as AppLanguage)
  i18n.on('languageChanged', (language) => setScriptLanguage(language as AppLanguage))
}
