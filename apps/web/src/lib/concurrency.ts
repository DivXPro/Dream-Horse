export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0
  const count = Math.min(Math.max(1, limit), items.length)
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (index < items.length) {
        const item = items[index]
        index += 1
        if (item === undefined) return
        await worker(item)
      }
    }),
  )
}
