export function serialByKey() {
  const pending = new Map<string, Promise<unknown>>()

  return async function run<Result>(key: string, operation: () => Promise<Result>): Promise<Result> {
    const previous = pending.get(key)
    const next = previous ? previous.then(operation, operation) : Promise.resolve().then(operation)
    pending.set(key, next)
    try {
      return await next
    } finally {
      if (pending.get(key) === next) pending.delete(key)
    }
  }
}
