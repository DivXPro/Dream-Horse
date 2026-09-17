import { describe, expect, test } from 'vitest'
import { appConfig } from '../src/config.js'

describe('appConfig 单一配置源', () => {
  test('单机默认值:本地 /api + 默认工作区', () => {
    expect(appConfig.apiBase).toBe('/api')
    expect(appConfig.workspaceId).toBe('workspace_dreamloom')
  })
})
