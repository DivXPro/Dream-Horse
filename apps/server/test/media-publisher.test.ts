import { describe, expect, test, vi } from 'vitest'
import { createOrderedMediaPublisher } from '../src/storage/media-publisher.js'

const media = { mimeType: 'video/mp4', data: Buffer.from('reference video') }

describe('ordered reference media publishers', () => {
  test('uses the next publisher when the preferred one fails', async () => {
    const signal = new AbortController().signal
    const preferred = vi.fn(async () => {
      throw new Error('Preferred publisher unavailable')
    })
    const higgsfield = vi.fn(async () => 'https://cdn.example/reference.mp4')
    const publisher = createOrderedMediaPublisher(
      { publish: preferred },
      { publish: higgsfield },
    )

    await expect(publisher?.publish(media, signal)).resolves.toBe('https://cdn.example/reference.mp4')
    expect(preferred).toHaveBeenCalledWith(media, signal)
    expect(higgsfield).toHaveBeenCalledWith(media, signal)
  })

  test('returns undefined when no publisher is configured', () => {
    expect(createOrderedMediaPublisher()).toBeUndefined()
  })

  test('reports every failure when all publishers fail', async () => {
    const publisher = createOrderedMediaPublisher(
      { publish: async () => { throw new Error('Preferred publisher failed') } },
      { publish: async () => { throw new Error('Higgsfield failed') } },
    )

    await expect(publisher?.publish(media)).rejects.toMatchObject({
      name: 'AggregateError',
      errors: [
        expect.objectContaining({ message: 'Preferred publisher failed' }),
        expect.objectContaining({ message: 'Higgsfield failed' }),
      ],
    })
  })
})
