import { describe, expect, test } from 'vitest'
import { createDb } from '../src/db/index.js'

describe('createDb 方言分派(单机 sqlite / SaaS postgres 的收口点)', () => {
  test('postgres:// 连接串明确抛「未实现」,而不是被当成文件路径', () => {
    expect(() => createDb('postgres://user:pass@db.internal:5432/dreamloom', ':memory:')).toThrow(
      /postgres.*未实现/,
    )
  })

  test('postgresql:// 别名同样抛「未实现」', () => {
    expect(() => createDb('postgresql://u:p@h/db', ':memory:')).toThrow(/postgres.*未实现/)
  })

  test('sqlite 内存库照常工作', () => {
    const db = createDb(':memory:', new URL('../drizzle', import.meta.url).pathname)
    expect(db).toBeDefined()
  })
})
