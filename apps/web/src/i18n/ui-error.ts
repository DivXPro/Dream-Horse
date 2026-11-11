import type { TFunction } from 'i18next'

/**
 * Error whose user-facing message lives in the locale bundles. Throw it from
 * non-component code (API layers); display sites resolve it with errorText()
 * so the copy follows the active UI language. Later i18n batches reuse this
 * contract as-is.
 */
export class UiError extends Error {
  constructor(
    readonly i18nKey: string,
    readonly params?: Record<string, unknown>,
  ) {
    super(i18nKey)
    this.name = 'UiError'
  }
}

/**
 * Resolves any thrown value to a display string: UiError via t() (with
 * interpolation params), other Errors via their message, anything else via
 * String(). Every catch block that surfaces text to the user should route
 * through here instead of reading err.message directly.
 */
export function errorText(err: unknown, t: TFunction): string {
  if (err instanceof UiError) {
    return err.params ? t(err.i18nKey, err.params) : t(err.i18nKey)
  }
  if (err instanceof Error) return err.message
  return String(err)
}
