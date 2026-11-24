import { describe, expect, it } from 'vitest';
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale';

describe('resolveAgentLocale', () => {
  it("maps 'en' to 'en'", () => {
    expect(resolveAgentLocale('en')).toBe('en');
  });

  it("maps 'en-US,en;q=0.9' to 'en'", () => {
    expect(resolveAgentLocale('en-US,en;q=0.9')).toBe('en');
  });

  it("maps 'ja' to 'ja'", () => {
    expect(resolveAgentLocale('ja')).toBe('ja');
  });

  it("maps 'ja-JP,ja;q=0.9' to 'ja'", () => {
    expect(resolveAgentLocale('ja-JP,ja;q=0.9')).toBe('ja');
  });

  it("maps 'ru-RU' to 'ru'", () => {
    expect(resolveAgentLocale('ru-RU')).toBe('ru');
  });

  it("maps 'zh-TW' to 'zh-CN'", () => {
    expect(resolveAgentLocale('zh-TW')).toBe('zh-CN');
  });

  it.each([
    ['FR-ca,fr;q=0.9', 'fr'],
    ['es-MX', 'es'],
    ['pt-BR', 'pt'],
    ['pt-PT', 'pt'],
    ['ko-KR', 'ko'],
  ])('maps %s to %s', (header, locale) => {
    expect(resolveAgentLocale(header)).toBe(locale);
  });

  it("maps 'de-DE' to 'zh-CN'", () => {
    expect(resolveAgentLocale('de-DE')).toBe('zh-CN');
  });

  it('maps undefined to zh-CN', () => {
    expect(resolveAgentLocale(undefined)).toBe('zh-CN');
  });

  it("maps '' to 'zh-CN'", () => {
    expect(resolveAgentLocale('')).toBe('zh-CN');
  });
});
