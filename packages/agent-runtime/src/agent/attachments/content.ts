import { imageSize } from 'image-size'

export function isTextAttachment({ mimeType, originalName }: { mimeType: string; originalName: string }): boolean {
  return mimeType.startsWith('text/') || /json|xml|javascript|csv|yaml|x-yaml/.test(mimeType) ||
    /\.(txt|md|json|csv|ya?ml|xml|tsx?|jsx?|css|html|py|java|go|rs|sql)$/i.test(originalName)
}

/**
 * Decodes the bytes as UTF-8 text when the MIME or the original extension
 * says text (code, markup, data formats included). NUL bytes or invalid
 * UTF-8 mean binary → null. DB metadata is authoritative, not the part.
 */
export function decodeUtf8Attachment(attachment: { mimeType: string; originalName: string }, data: Buffer): string | null {
  if (!isTextAttachment(attachment) || data.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return null
  }
}

/** Exact-match against the provider-declared native file media types. */
export function supportsNativeFile(mimeType: string, supported: string[]) {
  return supported.includes(mimeType)
}

/** image-size must actually decode the bytes — the browser MIME is not trusted. */
export function hasValidImageSignature(data: Buffer): boolean {
  try {
    imageSize(new Uint8Array(data))
    return true
  } catch {
    return false
  }
}

/** PDF magic bytes. */
export function hasValidPdfSignature(data: Buffer): boolean {
  return data.subarray(0, 5).toString('latin1') === '%PDF-'
}

/**
 * Signature gate before native (Data URL) conversion: images must decode
 * with image-size, PDFs must carry the %PDF- magic. Declared types without
 * a registered checker fail closed — only verified image/PDF bytes may
 * become Data URLs, everything else is rejected as invalid content.
 */
export function hasNativeFileSignature(mimeType: string, data: Buffer): boolean {
  if (mimeType.startsWith('image/')) return hasValidImageSignature(data)
  if (mimeType === 'application/pdf') return hasValidPdfSignature(data)
  return false
}
