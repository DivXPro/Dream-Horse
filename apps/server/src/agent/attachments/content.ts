import { imageSize } from 'image-size'
import type { AgentAttachment } from './types.js'

/**
 * Decodes the bytes as UTF-8 text when the MIME or the original extension
 * says text (code, markup, data formats included). NUL bytes or invalid
 * UTF-8 mean binary → null. DB metadata is authoritative, not the part.
 */
export function decodeUtf8Attachment(attachment: AgentAttachment, data: Buffer): string | null {
  const textMime = attachment.mimeType.startsWith('text/') || /json|xml|javascript|csv|yaml|x-yaml/.test(attachment.mimeType)
  const textExtension = /\.(txt|md|json|csv|ya?ml|xml|tsx?|jsx?|css|html|py|java|go|rs|sql)$/i.test(attachment.originalName)
  if ((!textMime && !textExtension) || data.includes(0)) return null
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
 * Signature gate before native (Data URL) conversion. Images are verified
 * with image-size, PDFs by their magic bytes; declared types without a known
 * checker pass on the capability declaration alone.
 */
export function hasNativeFileSignature(mimeType: string, data: Buffer): boolean {
  if (mimeType.startsWith('image/')) return hasValidImageSignature(data)
  if (mimeType === 'application/pdf') return hasValidPdfSignature(data)
  return true
}
