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
  // 协议错误对象(如 camera-studio 的 AgentErrorDto)不是 Error 实例,但携带
  // 服务端原文 message;逐字透传,避免退化成 '[object Object]'。
  if (
    typeof err === 'object' && err !== null &&
    typeof (err as { message?: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message
  }
  return String(err)
}
