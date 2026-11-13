import { renderToStaticMarkup } from 'react-dom/server'
import type { Icon as LucideIcon } from '@phosphor-icons/react'
import { TextAlignLeft as AlignLeft, ArrowsLeftRight as ArrowRightLeft, FilmSlate as Clapperboard, ChatText as MessageSquare, BracketsRound as Parentheses, Note as StickyNote, Subtitles, UserCircle as UserRound } from '@phosphor-icons/react'
import type { ConvertibleBlockType } from '@dreamloom/script-react'

export const FORMAT_ICONS: Record<ConvertibleBlockType, LucideIcon> = {
  sceneHeading: Clapperboard,
  characterCue: UserRound,
  action: AlignLeft,
  dialogue: MessageSquare,
  parenthetical: Parentheses,
  transition: ArrowRightLeft,
  subtitle: Subtitles,
  note: StickyNote,
}

const FORMAT_ICON_MARKUP = new Map<ConvertibleBlockType, string>()

export function renderFormatIcon(type: ConvertibleBlockType): string {
  const cached = FORMAT_ICON_MARKUP.get(type)
  if (cached !== undefined) return cached
  const Icon = FORMAT_ICONS[type]
  const markup = renderToStaticMarkup(<Icon aria-hidden="true" width={16} height={16} />)
  FORMAT_ICON_MARKUP.set(type, markup)
  return markup
}
