import { and, desc, eq, inArray } from 'drizzle-orm'
import {
  characterLookImageCommand,
  characterLookJobRefId,
  stripCharacterPresentationLine,
} from '@dreamloom/script-core'
import {
  CHARACTER_PROFILE_LABELS,
  composePromptLanguage,
} from '@dreamloom/agent-runtime/i18n/content-prompt'
import type { Db } from '../db/index.js'
import { assets, characters, imageGenJobs } from '../db/schema.js'
import { readDefaultLook } from '../entities/looks.js'
import type { EntityImageBinding } from './binding.js'
import { ImageGenError } from './errors.js'
import type { ImageGenService } from './service.js'

const composition = {
  'zh-CN': {
    styling: '最终画布必须为正方形 1:1（宽高相等）。单人定妆照，纯色背景铺满画面。角色正面居中，头到脚完整入镜，左右留出均衡的空间。单幅单视角。',
    three_view: '以参考定妆照锁定造型。同一画面呈现三个完整全身像，从左到右依次为正面、侧面、背面。三个全身像共用连续的纯色背景，彼此用自然留白隔开，无重叠或裁切，无分隔线、边框或拼贴接缝。',
  },
  en: {
    styling: 'Square 1:1 canvas required (equal width and height). Center one full-body front view, head to toe, with balanced space on both sides and a solid-color background filling the frame. Single-view costume reference.',
    three_view: 'Preserve the styling from the reference. Show three full-body views from left to right: front, side, and back. Leave open space between the views on one continuous plain background. Keep each figure fully visible with no overlap, dividers, borders, or seams.',
  },
  ja: {
    styling: '仕上がりは必ず正方形 1:1（幅と高さが同じ）。画面全体を単色の背景にし、一人の正面全身像を頭から足先まで中央に収め、左右に均等な余白を取る。衣装確認用の一枚絵で、正面の一視点のみ。',
    three_view: '参照画像の衣装とスタイリングを維持する。ひと続きの無地の背景に、左から正面・側面・背面の全身像を余白を空けて並べる。重なりや見切れがなく、仕切り線、枠、つなぎ目のない一枚の画像にする。',
  },
  ru: {
    styling: 'Квадратный холст 1:1 обязателен (ширина равна высоте). Один вид персонажа спереди в полный рост, от головы до ступней. Фигура по центру, с равными полями по бокам. Однотонный фон заполняет весь кадр.',
    three_view: 'Сохрани образ с референса. На едином однотонном фоне покажи три фигуры в полный рост слева направо: спереди, сбоку и сзади. Оставь между фигурами свободное пространство. Без перекрытий, обрезки, разделительных линий, рамок и стыков.',
  },
  ko: {
    styling: '최종 이미지는 반드시 정사각형 1:1 화면(가로와 세로가 같은 크기)으로 만든다. 화면 전체에 단색 배경을 깔고, 인물 한 명의 정면 전신을 머리부터 발끝까지 중앙에 담으며 좌우 여백은 균등하게 둔다. 정면 한 컷만 담은 의상 참고 이미지.',
    three_view: '참조 이미지의 스타일링을 유지한다. 하나로 이어지는 단색 배경에 왼쪽부터 정면, 측면, 후면 전신을 배치한다. 인물 사이에는 여백을 두고, 겹치거나 잘리는 부분과 구분선, 테두리, 이음매가 없도록 한다.',
  },
} as const

export const CHARACTER_LOOK_SUBJECT_SCOPE = {
  'zh-CN': '描述和参考图仅用于还原目标角色本人的外貌、妆发、服装、佩戴的配饰和个人辅助器具。每个视角都只呈现同一角色，采用本人可独立完成的自然姿态，背景为纯色。即使描述或参考图中出现其他人物、车辆、家具、布景、剧情道具或依赖它们的姿态，也一律省略。',
  en: "Use the descriptions and reference image only for this character's appearance, hair, makeup, clothing, worn accessories, and personal assistive devices. Show the same character in every view in a natural, independent pose on a plain background. Omit other people, vehicles, furniture, scenery, story props, and poses that depend on them, even if they appear in the source material.",
  ja: '説明と参照画像から反映するのは、対象人物本人の外見、髪型、メイク、衣装、身に着ける装身具、本人が使う補助具だけ。どの角度も同じ対象人物だけを、本人が自分で取れる自然な姿勢で無地の背景に描く。説明や参照画像にあっても、他の人物、車両、家具、セット、劇中の小道具、それらに頼る姿勢は描かない。',
  ru: 'Используй описания и референс только для внешности, причёски, грима, одежды, носимых аксессуаров и индивидуальных вспомогательных средств этого персонажа. Покажи одного и того же персонажа во всех ракурсах на однотонном фоне в естественной позе, которую он может принять самостоятельно. Не добавляй других людей, транспорт, мебель, декорации, сюжетный реквизит и позы, которые от них зависят, даже если они есть в исходных материалах.',
  ko: '설명과 참조 이미지는 대상 인물의 외형, 헤어스타일, 화장, 의상, 착용하는 액세서리, 개인 보조기기에만 사용한다. 모든 각도에서 같은 인물만 단색 배경에 담고, 혼자 취할 수 있는 자연스러운 자세를 사용한다. 설명이나 참조 이미지에 있어도 다른 인물, 차량, 가구, 배경 세트, 극 중 소품과 그것들에 의존하는 자세는 제외한다.',
} as const satisfies Record<keyof typeof composition, string>

export function isCharacterLookBinding(binding: EntityImageBinding | undefined): binding is Extract<EntityImageBinding, { field: 'lookAsset' }> {
  return binding?.entity === 'character' && binding.field === 'lookAsset'
}

export async function assertFrontCostumeIdle(db: Db, dramaId: string, characterId: string): Promise<void> {
  const jobs = await db.select({ id: imageGenJobs.id, request: imageGenJobs.requestJson }).from(imageGenJobs)
    .where(and(eq(imageGenJobs.dramaId, dramaId), inArray(imageGenJobs.status, ['queued', 'running', 'finalizing'])))
    .orderBy(desc(imageGenJobs.createdAt), desc(imageGenJobs.id))
  const blockingJob = jobs.find(({ request }) => {
    const binding = (request as { binding?: Record<string, unknown> } | null)?.binding
    return binding?.entity === 'character' && binding.entityId === characterId && (
      binding.field === 'stylingAssetId' || (binding.field === 'lookAsset' && binding.lookAssetRole === 'reference')
    )
  })
  if (blockingJob) {
    throw new ImageGenError(
      'REFERENCE_IN_PROGRESS',
      `Wait for front costume reference job ${blockingJob.id} to finish before generating a three-view sheet.`,
      blockingJob.id,
    )
  }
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
  if (!referenceId) {
    if (isThreeView) await assertFrontCostumeIdle(db, dramaId, characterId)
    throw new ImageGenError('REFERENCE_REQUIRED', `Generate ${referenceType} first.`)
  }
  const [reference] = await db.select({ id: assets.id }).from(assets)
    .where(and(eq(assets.dramaId, dramaId), eq(assets.id, referenceId)))
  if (!reference) {
    if (isThreeView) await assertFrontCostumeIdle(db, dramaId, characterId)
    throw new ImageGenError('REFERENCE_REQUIRED', `The reference image is missing. Generate ${referenceType} first.`)
  }

  const language = composePromptLanguage(contentLanguage)
  const labels = CHARACTER_PROFILE_LABELS[language]
  const appearance = stripCharacterPresentationLine(character.appearance)?.trim()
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
