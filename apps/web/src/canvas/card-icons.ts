import { Cube, FilmStrip, ImageSquare, MagicWand, PencilSimple, SpeakerHigh, TextT, VideoCamera, type Icon } from '@phosphor-icons/react'
import type { CardKind } from './cards.js'

export const cardIcons = {
  text: TextT, image: ImageSquare, video: VideoCamera, audio: SpeakerHigh,
  imageGen: MagicWand, videoGen: FilmStrip, imageEdit: PencilSimple, stage: Cube,
} satisfies Record<CardKind, Icon>
export const cardKinds = Object.keys(cardIcons) as CardKind[]
