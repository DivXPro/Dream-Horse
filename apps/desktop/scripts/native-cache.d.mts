export interface NativeCacheMetadata {
  electronVersion: string
  platform: string
  arch: string
  mode: 'compile' | 'prebuilt'
}

export function serializeNativeCache(metadata: NativeCacheMetadata): string
export function isNativeCacheCurrent(raw: string, expected: NativeCacheMetadata): boolean
