import { describe, expect, test } from 'vitest'
import { parseTodoListSnapshot, todoListSchema } from '../src/todo-list.js'

const todos = [
  { id: 'read', content: '  Read the episode  ', status: 'completed' as const },
  { id: 'translate', content: 'Translate scenes 7–9', status: 'in_progress' as const },
  { id: 'review', content: 'Review the result', status: 'pending' as const },
]

describe('Todo List schema', () => {
  test('normalizes content and accepts one current item', () => {
    expect(todoListSchema.parse(todos)).toEqual([
      { ...todos[0], content: 'Read the episode' },
      todos[1],
      todos[2],
    ])
  })

  test('rejects duplicate IDs and more than one in-progress item', () => {
    expect(todoListSchema.safeParse([todos[0], { ...todos[1], id: 'read' }]).success).toBe(false)
    expect(todoListSchema.safeParse([todos[1], { ...todos[2], status: 'in_progress' }]).success).toBe(false)
  })

  test('reads only successful tool snapshots', () => {
    expect(parseTodoListSnapshot({ todos })).toHaveLength(3)
    expect(parseTodoListSnapshot({ error: 'invalid' })).toBeUndefined()
    expect(parseTodoListSnapshot(undefined)).toBeUndefined()
  })
})
