import { describe, expect, it } from 'vitest';
import { resolveAgentLocale } from '../src/i18n/locale.js';

describe('resolveAgentLocale', () => {
  it("maps 'en' to 'en'", () => {
    expect(resolveAgentLocale('en')).toBe('en');
  });

  it("maps 'en-US,en;q=0.9' to 'en'", () => {
    expect(resolveAgentLocale('en-US,en;q=0.9')).toBe('en');
  });

  it("maps 'fr-FR' to 'zh-CN'", () => {
    expect(resolveAgentLocale('fr-FR')).toBe('zh-CN');
  });

  it('maps undefined to zh-CN', () => {
    expect(resolveAgentLocale(undefined)).toBe('zh-CN');
  });

  it("maps '' to 'zh-CN'", () => {
    expect(resolveAgentLocale('')).toBe('zh-CN');
  });
});
