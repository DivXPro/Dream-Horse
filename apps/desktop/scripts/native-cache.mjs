export function serializeNativeCache(metadata) {
  return `${JSON.stringify(metadata)}\n`
}

export function isNativeCacheCurrent(raw, expected) {
  try {
    const cached = JSON.parse(raw)
    return (
      cached.electronVersion === expected.electronVersion &&
      cached.platform === expected.platform &&
      cached.arch === expected.arch &&
      cached.mode === expected.mode
    )
  } catch {
    return false
  }
}
