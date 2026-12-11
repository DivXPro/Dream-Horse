import { describe, expect, test } from 'vitest'
import { createSteerInbox } from '../src/steer-inbox.js'

describe('steer inbox', () => {
  test('delivers accepted messages in order and closes only when empty', () => {
    const inbox = createSteerInbox()
    const first = { id: 'one', role: 'user' as const, parts: [{ type: 'text' as const, text: 'first' }] }
    const second = { id: 'two', role: 'user' as const, parts: [{ type: 'text' as const, text: 'second' }] }

    expect(inbox.enqueue(first)).toBe(true)
    expect(inbox.enqueue(second)).toBe(true)
    expect(inbox.closeIfEmpty()).toBe(false)
    expect(inbox.drain()).toEqual([first, second])
    expect(inbox.closeIfEmpty()).toBe(true)
    expect(inbox.enqueue(first)).toBe(false)
    expect(inbox.drain()).toEqual([])
  })

  test('confirms submitted messages only after they are persisted', async () => {
    const inbox = createSteerInbox()
    const message = { id: 'one', role: 'user' as const, parts: [{ type: 'text' as const, text: 'change' }] }
    let confirmed = false
    const submitted = inbox.submit(message).then((result) => { confirmed = result })
    const batch = inbox.take()
    await Promise.resolve()
    expect(confirmed).toBe(false)
    expect(batch.map((item) => item.message)).toEqual([message])
    batch[0]!.finish(true)
    await submitted
    expect(confirmed).toBe(true)
  })

  test('rejects pending submissions when a turn stops', async () => {
    const inbox = createSteerInbox()
    const submitted = inbox.submit({ id: 'one', role: 'user', parts: [{ type: 'text', text: 'change' }] })
    inbox.close()
    await expect(submitted).resolves.toBe(false)
    expect(inbox.enqueue({ id: 'two', role: 'user', parts: [] })).toBe(false)
  })

  test('treats a repeated submission as one message and rejects conflicting content', async () => {
    const inbox = createSteerInbox()
    const message = { id: 'one', role: 'user' as const, parts: [{ type: 'text' as const, text: 'change' }] }
    const first = inbox.submit(message)
    const retry = inbox.submit(message)
    const conflict = inbox.submit({ ...message, parts: [{ type: 'text', text: 'different' }] })
    const batch = inbox.take()
    expect(batch).toHaveLength(1)
    batch[0]!.finish(true)
    await expect(first).resolves.toBe(true)
    await expect(retry).resolves.toBe(true)
    await expect(conflict).resolves.toBe(false)
  })
})
