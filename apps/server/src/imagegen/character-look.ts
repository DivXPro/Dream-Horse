import { and, eq } from 'drizzle-orm'
import { characterLookImageCommand, characterLookJobRefId } from '@dreamloom/script-core'
import {
  CHARACTER_PROFILE_LABELS,
  composePromptLanguage,
} from '@dreamloom/agent-runtime/i18n/content-prompt'
import type { Db } from '../db/index.js'
import { assets, characters } from '../db/schema.js'
import { readDefaultLook } from '../entities/looks.js'
import type { EntityImageBinding } from './binding.js'
import { ImageGenError } from './errors.js'
import type { ImageGenService } from './service.js'

const composition = {
  'zh-CN': {
    styling: '单人定妆照。纯色背景，只出现一个角色的正面全身像，头脚完整，无分格或其他视角。',
    three_view: '以参考定妆照锁定造型。同一画面呈现三个完整全身像，从左到右依次为正面、侧面、背面。三个全身像共用连续的纯色背景，彼此用自然留白隔开，无重叠或裁切，无分隔线、边框或拼贴接缝。',
  },
  en: {
    styling: 'Single character costume reference. Show exactly one full-body front view, head to toe, on a plain background. Use a single panel with no other views.',
    three_view: 'Preserve the styling from the reference. Show three full-body views from left to right: front, side, and back. Leave open space between the views on one continuous plain background. Keep each figure fully visible with no overlap, dividers, borders, or seams.',
  },
  ja: {
    styling: '衣装・スタイリング確認用。無地の背景に一人の正面全身像を頭から足先まで収める。分割や別角度は入れない。',
    three_view: '参照画像の衣装とスタイリングを維持する。ひと続きの無地の背景に、左から正面・側面・背面の全身像を余白を空けて並べる。重なりや見切れがなく、仕切り線、枠、つなぎ目のない一枚の画像にする。',
  },
  ru: {
    styling: 'Референс костюма одного персонажа. Покажи один вид спереди в полный рост на однотонном фоне, без деления на панели и других ракурсов.',
    three_view: 'Сохрани образ с референса. На едином однотонном фоне покажи три фигуры в полный рост слева направо: спереди, сбоку и сзади. Оставь между фигурами свободное пространство. Без перекрытий, обрезки, разделительных линий, рамок и стыков.',
  },
  ko: {
    styling: '한 인물의 의상과 스타일링을 보여 주는 이미지. 단색 배경에 정면 전신을 머리부터 발끝까지 한 번만 담고 칸 분할이나 다른 각도는 넣지 않는다.',
    three_view: '참조 이미지의 스타일링을 유지한다. 하나로 이어지는 단색 배경에 왼쪽부터 정면, 측면, 후면 전신을 배치한다. 인물 사이에는 여백을 두고, 겹치거나 잘리는 부분과 구분선, 테두리, 이음매가 없도록 한다.',
  },
} as const

export function isCharacterLookBinding(binding: EntityImageBinding | undefined): binding is Extract<EntityImageBinding, { field: 'lookAsset' }> {
  return binding?.entity === 'character' && binding.field === 'lookAsset'
}

export async function createCharacterLookJob(
  db: Db,
  imageGen: Pick<ImageGenService, 'createJob'>,
  dramaId: string,
  body: unknown,
) {
  const parsed = characterLookImageCommand.safeParse(body)
  if (!parsed.success) throw new ImageGenError('INVALID_REQUEST', parsed.error.issues[0]!.message)
  const { characterId, kind, contentLanguage, provider, model } = parsed.data
  const [character] = await db.select().from(characters)
    .where(and(eq(characters.dramaId, dramaId), eq(characters.id, characterId)))
  if (!character) throw new ImageGenError('INVALID_REQUEST', `character not found: ${characterId}`)

  const look = await readDefaultLook(db, dramaId, characterId)
  const isThreeView = kind === 'three_view'
  const referenceId = isThreeView
    ? look?.assets.find((asset) => asset.role === 'reference')?.assetId
    : character.avatarAssetId
  const referenceType = isThreeView ? 'a front costume reference' : 'a character portrait'
  if (!referenceId) throw new ImageGenError('REFERENCE_REQUIRED', `Generate ${referenceType} first.`)
  const [reference] = await db.select({ id: assets.id }).from(assets)
    .where(and(eq(assets.dramaId, dramaId), eq(assets.id, referenceId)))
  if (!reference) throw new ImageGenError('REFERENCE_REQUIRED', `The reference image is missing. Generate ${referenceType} first.`)

  const language = composePromptLanguage(contentLanguage)
  const labels = CHARACTER_PROFILE_LABELS[language]
  const appearance = character.appearance?.trim()
  const stylingNote = look?.stylingNote?.trim()
  const prompt = [
    character.name,
    composition[language][kind],
    ...(appearance ? [`${labels.appearance}:${appearance}`] : []),
    ...(stylingNote ? [`${labels.styling}:${stylingNote}`] : []),
  ].join('\n')

  return imageGen.createJob(dramaId, {
    prompt,
    contentLanguage,
    provider,
    model,
    mode: 'image_to_image',
    targetAssetType: 'character_styling',
    refId: characterLookJobRefId(characterId),
    referenceAssetIds: [reference.id],
    binding: { entity: 'character', entityId: characterId, field: 'lookAsset', lookAssetRole: isThreeView ? 'three_view' : 'reference' },
    size: { width: isThreeView ? 1536 : 1024, height: 1024 },
  })
}
