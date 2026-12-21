import type { Character } from './schema.js'

const PRESENTATION_LINE = /^[ \t]*\[(?:呈现|Presentation)\][ \t]*\S[^\r\n]*(?:\r?\n|$)/gm

/**
 * 角色形象图的唯一提示词口径：只使用形象描述，服化道留给造型图片。
 * 角色卡与 Agent 共用，避免两个入口各自拼词。
 */
export function composeCharacterAvatarPrompt(
  character: Pick<Character, 'name'> & { appearance?: string | null | undefined },
): string {
  const appearance = character.appearance?.trim()
  return appearance ? appearance : `${character.name}的角色形象照`
}

export function hasCharacterPresentationLine(appearance: string): boolean {
  return appearance.search(PRESENTATION_LINE) !== -1
}

export function stripCharacterPresentationLine(appearance: string | null | undefined): string | undefined {
  const details = appearance?.replace(PRESENTATION_LINE, '')
  return details === appearance ? details : details?.trim() || undefined
}
