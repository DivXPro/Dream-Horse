export type MediaPublisher = {
  publish(media: { mimeType: string; data: Buffer }, signal?: AbortSignal): Promise<string>
}

export function createOrderedMediaPublisher(
  ...publishers: MediaPublisher[]
): MediaPublisher | undefined {
  if (publishers.length === 0) return undefined
  return {
    async publish(media, signal) {
      const failures: unknown[] = []
      for (const publisher of publishers) {
        try {
          return await publisher.publish(media, signal)
        } catch (error) {
          failures.push(error)
        }
      }
      throw new AggregateError(failures, 'All reference media publishers failed')
    },
  }
}
