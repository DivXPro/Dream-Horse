import { expect, test } from 'vitest'
import { runWithConcurrency } from './concurrency.js'

test('runWithConcurrency keeps at most the requested number in flight', async () => {
  let inFlight = 0
  let peak = 0
  const completed: number[] = []

  await runWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    await new Promise((resolve) => setTimeout(resolve, 5))
    completed.push(item)
    inFlight -= 1
  })

  expect(peak).toBe(2)
  expect(completed.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
})
