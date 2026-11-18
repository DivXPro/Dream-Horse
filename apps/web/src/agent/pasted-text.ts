export const PASTED_TEXT_ATTACHMENT_MIN_LENGTH = 2000

export type PastedTextData = { name: string; text: string }

/** Preserve the native paste for short or rich content; only large plain-text
    pastes become an attachment-style card so they do not overwhelm the composer. */
export function shouldConvertPastedText(text: string): boolean {
  return text.length >= PASTED_TEXT_ATTACHMENT_MIN_LENGTH
}

export function pastedTextData(text: string, existingNames: readonly string[]): PastedTextData {
  const names = new Set(existingNames)
  let index = 1
  let name = 'pasted-text.txt'
  while (names.has(name)) {
    index += 1
    name = `pasted-text-${index}.txt`
  }
  return { name, text }
}
