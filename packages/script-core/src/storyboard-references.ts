import { composePromptLanguage, type DramaContentLanguage } from './language.js'
import type { Character, CharacterLookAsset, Set } from './schema.js'

export const STORYBOARD_PROMPT_TEXT = {
  'zh-CN': {
    set: (name: string) => `布景「${name}」堪景图`,
    multiView: (name: string) => `布景「${name}」多视角图(空间结构与机位关系参考)`,
    topView: (name: string) => `布景「${name}」俯视布局图(平面结构与动线参考)`,
    topViewSimple: (name: string) => `布景「${name}」俯视布局图`,
    avatar: (name: string) => `角色「${name}」形象图`,
    styling: (name: string) => `角色「${name}」定妆照`,
    threeView: (name: string) => `角色「${name}」三视图`,
    lookComposite: (name: string) => `角色「${name}」的形象与造型参考图，图中各视角均为同一角色`,
    prop: (name: string) => `道具「${name}」设定图`,
    multiViewNote: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。',
    threeViewNote: '角色三视图仅用于还原同一角色的造型。每个角色在镜头画面中只出现一次，使用符合机位的视角。',
  },
  en: {
    set: (name: string) => `Set scouting image for "${name}"`,
    multiView: (name: string) => `Multi-view image of "${name}" (spatial layout and camera positions)`,
    topView: (name: string) => `Top-view layout of "${name}" (floor plan and movement paths)`,
    topViewSimple: (name: string) => `Top-view layout of "${name}"`,
    avatar: (name: string) => `Character portrait of "${name}"`,
    styling: (name: string) => `Costume and styling sheet for "${name}"`,
    threeView: (name: string) => `Three-view character sheet for "${name}"`,
    lookComposite: (name: string) => `Portrait and styling reference for "${name}". All views show the same character.`,
    prop: (name: string) => `Prop concept image for "${name}"`,
    multiViewNote: 'Use the set multi-view image only as a spatial reference. Output one single-shot frame, not a grid or multi-view collage.',
    threeViewNote: 'Use the three-view sheet as a costume reference for one character. Show that character once, from the angle appropriate to the shot.',
  },
  ja: {
    set: (name: string) => `セット「${name}」のロケハン画像`,
    multiView: (name: string) => `セット「${name}」の多視点画像(空間構成とカメラ位置の参考)`,
    topView: (name: string) => `セット「${name}」の俯瞰レイアウト(平面構成と動線の参考)`,
    topViewSimple: (name: string) => `セット「${name}」の俯瞰レイアウト`,
    avatar: (name: string) => `人物「${name}」のポートレート`,
    styling: (name: string) => `人物「${name}」の衣装・スタイリング画像`,
    threeView: (name: string) => `人物「${name}」の三面図`,
    lookComposite: (name: string) => `人物「${name}」の顔と衣装・メイクの参考画像。すべての視点で同じ人物を示す。`,
    prop: (name: string) => `小道具「${name}」の設定画`,
    multiViewNote: 'セットの多視点画像は空間参考のみに使用し、単一カットの1画面を出力する。グリッドや多視点コラージュは生成しない。',
    threeViewNote: '三面図は同じ人物の衣装を参照するために使う。各人物はカメラ位置に合った角度で一人分だけ描く。',
  },
  ru: {
    set: (name: string) => `Референс декорации «${name}»`,
    multiView: (name: string) => `Декорация «${name}» с нескольких ракурсов (пространство и позиции камеры)`,
    topView: (name: string) => `План декорации «${name}» сверху (планировка и траектории движения)`,
    topViewSimple: (name: string) => `План декорации «${name}» сверху`,
    avatar: (name: string) => `Портрет персонажа «${name}»`,
    styling: (name: string) => `Костюм и стиль персонажа «${name}»`,
    threeView: (name: string) => `Персонаж «${name}» в трёх ракурсах`,
    lookComposite: (name: string) => `Портрет и образ персонажа «${name}». Во всех ракурсах изображён один и тот же персонаж.`,
    prop: (name: string) => `Концепт реквизита «${name}»`,
    multiViewNote: 'Используйте многоракурсное изображение декорации только как пространственный референс. Создайте один кадр, а не сетку или коллаж из нескольких ракурсов.',
    threeViewNote: 'Используйте три ракурса как референс образа одного персонажа. Покажите его в кадре один раз с ракурса, соответствующего камере.',
  },
  ko: {
    set: (name: string) => `세트 “${name}” 촬영 공간 참고 이미지`,
    multiView: (name: string) => `세트 “${name}” 다시점 이미지(공간 구조와 칼메라 위치 참고)`,
    topView: (name: string) => `세트 “${name}” 상단 레이아웃(평면 구조와 동선 참고)`,
    topViewSimple: (name: string) => `세트 “${name}” 상단 레이아웃`,
    avatar: (name: string) => `인물 “${name}” 초상화`,
    styling: (name: string) => `인물 “${name}” 의상 및 스타일링 이미지`,
    threeView: (name: string) => `인물 “${name}” 3면 도면`,
    lookComposite: (name: string) => `인물 “${name}”의 외모와 스타일링 참고 이미지. 모든 각도에 같은 인물이 등장한다.`,
    prop: (name: string) => `소품 “${name}” 설정 이미지`,
    multiViewNote: '세트 다시점 이미지는 공간 참고로만 사용하고 하나의 단일 샷 화면을 출력한다. 그리드나 다시점 콜라주는 생성하지 않는다.',
    threeViewNote: '삼면도는 한 인물의 스타일링을 참고하는 데 사용한다. 각 인물은 카메라 위치에 맞는 각도로 한 번만 등장한다.',
  },
} as const

export function preferredCharacterCostume(assets: readonly CharacterLookAsset[] | undefined): CharacterLookAsset | undefined {
  return assets?.find(({ role }) => role === 'three_view') ?? assets?.find(({ role }) => role === 'reference')
}

export function collectStoryboardReferences(
  set: Set | null | undefined,
  characters: readonly Character[],
  maxReferences = Number.POSITIVE_INFINITY,
  contentLanguage?: DramaContentLanguage,
  excludedAssetIds?: ReadonlySet<string>,
): { ids: string[]; labels: string[]; note?: string } {
  const text = STORYBOARD_PROMPT_TEXT[composePromptLanguage(contentLanguage)]
  const ids: string[] = []
  const labels: string[] = []
  function add(assetId: string | undefined, label: string): boolean {
    if (!assetId || ids.length >= maxReferences || excludedAssetIds?.has(assetId)) return false
    ids.push(assetId)
    labels.push(label)
    return true
  }

  let includesMultiView = false
  let includesThreeView = false
  if (set) {
    add(set.imageAssetId, text.set(set.name))
    includesMultiView = add(set.multiViewAssetId, text.multiView(set.name))
    add(set.topViewAssetId, text.topView(set.name))
  }
  for (const character of characters) {
    add(character.avatarAssetId, text.avatar(character.name))
    const costume = preferredCharacterCostume(character.look?.assets)
    if (costume?.role === 'three_view') {
      if (add(costume.assetId, text.threeView(character.name))) includesThreeView = true
    } else {
      add(costume?.assetId, text.styling(character.name))
    }
  }
  const note = [includesMultiView && text.multiViewNote, includesThreeView && text.threeViewNote].filter(Boolean).join(' ')
  return { ids, labels, ...(note ? { note } : {}) }
}
