import { describe, expect, test } from 'vitest'
import { appConfig } from '../src/config.js'

describe('appConfig 单一配置源', () => {
  test('API 基址通过配置提供，drama ID 由工作台 URL 指定', () => {
    expect(appConfig.apiBase).toBe('/api')
    expect(appConfig).not.toHaveProperty('dramaId')
  })
})
