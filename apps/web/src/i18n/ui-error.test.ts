import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getI18n, initI18n } from './index.js'
import { UiError, errorText } from './ui-error.js'

describe('UiError / errorText', () => {
  beforeEach(async () => {
    localStorage.clear()
    vi.stubGlobal('navigator', { ...navigator, language: 'zh-CN' })
    await initI18n()
  })

  test('UiError 携带 i18nKey 与 params,且是 Error 实例', () => {
    const err = new UiError('shell.account.menuLabel', { name: 'A' })
    expect(err).toBeInstanceOf(Error)
    expect(err.i18nKey).toBe('shell.account.menuLabel')
    expect(err.params).toEqual({ name: 'A' })
  })

  test('zh-CN 下 errorText 对 UiError 走 t() 插值', () => {
    const text = errorText(new UiError('shell.account.menuLabel', { name: 'A' }), getI18n().t)
    expect(text).toBe('A 账户菜单')
  })

  test('en 下 errorText 对 UiError 输出英文插值', async () => {
    await getI18n().changeLanguage('en')
    const text = errorText(new UiError('shell.account.menuLabel', { name: 'A' }), getI18n().t)
    expect(text).toBe('A account menu')
  })

  test('普通 Error 透传 message,不经过 t()', async () => {
    await getI18n().changeLanguage('en')
    expect(errorText(new Error('保存失败'), getI18n().t)).toBe('保存失败')
  })

  test('非 Error 值退化为 String()', () => {
    expect(errorText('oops', getI18n().t)).toBe('oops')
    expect(errorText(42, getI18n().t)).toBe('42')
  })

  test('含 message 字符串字段的普通对象(AgentErrorDto 等协议对象)透传 message', async () => {
    await getI18n().changeLanguage('en')
    expect(errorText({ message: '顶点数超限' }, getI18n().t)).toBe('顶点数超限')
    expect(errorText({ code: 'quota', message: '超出配额' }, getI18n().t)).toBe('超出配额')
  })

  test('无 message 字段的普通对象仍退化为 String()', () => {
    expect(errorText({ code: 'quota' }, getI18n().t)).toBe('[object Object]')
  })
})
