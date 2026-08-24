/**
 * Isomorphic Uint8Array ⇄ base64 helpers shared by the HTTP workspace store
 * and the server's DTO layer. `btoa`/`atob` exist in both Node ≥16 and
 * browsers, so no Buffer or DOM dependency is required. Chunking avoids
 * argument-count limits of `String.fromCharCode(...bytes)` on large updates.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
