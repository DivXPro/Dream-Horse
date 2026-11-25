import { composePromptLanguage, type DramaContentLanguage } from './language.js'
import type { Character, Set } from './schema.js'

export const STORYBOARD_PROMPT_TEXT = {
  'zh-CN': {
    set: (name: string) => `布景「${name}」堪景图`,
    multiView: (name: string) => `布景「${name}」多视角图(空间结构与机位关系参考)`,
    topView: (name: string) => `布景「${name}」俯视布局图(平面结构与动线参考)`,
    topViewSimple: (name: string) => `布景「${name}」俯视布局图`,
    avatar: (name: string) => `角色「${name}」形象图`,
    styling: (name: string) => `角色「${name}」定妆照`,
    threeView: (name: string) => `角色「${name}」三视图`,
    prop: (name: string) => `道具「${name}」设定图`,
    multiViewNote: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。',
  },
  en: {
    set: (name: string) => `Set scouting image for "${name}"`,
    multiView: (name: string) => `Multi-view image of "${name}" (spatial layout and camera positions)`,
    topView: (name: string) => `Top-view layout of "${name}" (floor plan and movement paths)`,
    topViewSimple: (name: string) => `Top-view layout of "${name}"`,
    avatar: (name: string) => `Character portrait of "${name}"`,
    styling: (name: string) => `Costume and styling sheet for "${name}"`,
    threeView: (name: string) => `Three-view character sheet for "${name}"`,
    prop: (name: string) => `Prop concept image for "${name}"`,
    multiViewNote: 'Use the set multi-view image only as a spatial reference. Output one single-shot frame, not a grid or multi-view collage.',
  },
  ja: {
    set: (name: string) => `セット「${name}」のロケハン画像`,
    multiView: (name: string) => `セット「${name}」の多視点画像(空間構成とカメラ位置の参考)`,
    topView: (name: string) => `セット「${name}」の俯瞰レイアウト(平面構成と動線の参考)`,
    topViewSimple: (name: string) => `セット「${name}」の俯瞰レイアウト`,
    avatar: (name: string) => `人物「${name}」のポートレート`,
    styling: (name: string) => `人物「${name}」の衣装・スタイリング画像`,
    threeView: (name: string) => `人物「${name}」の三面図`,
    prop: (name: string) => `小道具「${name}」の設定画`,
    multiViewNote: 'セットの多視点画像は空間参考のみに使用し、単一カットの1画面を出力する。グリッドや多視点コラージュは生成しない。',
  },
  ru: {
    set: (name: string) => `Референс декорации «${name}»`,
    multiView: (name: string) => `Декорация «${name}» с нескольких ракурсов (пространство и позиции камеры)`,
    topView: (name: string) => `План декорации «${name}» сверху (планировка и траектории движения)`,
    topViewSimple: (name: string) => `План декорации «${name}» сверху`,
    avatar: (name: string) => `Портрет персонажа «${name}»`,
    styling: (name: string) => `Костюм и стиль персонажа «${name}»`,
    threeView: (name: string) => `Персонаж «${name}» в трёх ракурсах`,
    prop: (name: string) => `Концепт реквизита «${name}»`,
    multiViewNote: 'Используйте многоракурсное изображение декорации только как пространственный референс. Создайте один кадр, а не сетку или коллаж из нескольких ракурсов.',
  },
  ko: {
    set: (name: string) => `세트 “${name}” 촬영 공간 참고 이미지`,
    multiView: (name: string) => `세트 “${name}” 다시점 이미지(공간 구조와 칼메라 위치 참고)`,
    topView: (name: string) => `세트 “${name}” 상단 레이아웃(평면 구조와 동선 참고)`,
    topViewSimple: (name: string) => `세트 “${name}” 상단 레이아웃`,
    avatar: (name: string) => `인물 “${name}” 초상화`,
    styling: (name: string) => `인물 “${name}” 의상 및 스타일링 이미지`,
    threeView: (name: string) => `인물 “${name}” 3면 도면`,
    prop: (name: string) => `소품 “${name}” 설정 이미지`,
    multiViewNote: '세트 다시점 이미지는 공간 참고로만 사용하고 하나의 단일 샷 화면을 출력한다. 그리드나 다시점 콜라주는 생성하지 않는다.',
  },
} as const

export function collectStoryboardReferences(
  set: Set | null | undefined,
  characters: readonly Character[],
  maxReferences = Number.POSITIVE_INFINITY,
  contentLanguage?: DramaContentLanguage,
): { ids: string[]; labels: string[]; note?: string } {
  const text = STORYBOARD_PROMPT_TEXT[composePromptLanguage(contentLanguage)]
  const ids: string[] = []
  const labels: string[] = []
  function add(assetId: string | undefined, label: string): boolean {
    if (!assetId || ids.length >= maxReferences) return false
    ids.push(assetId)
    labels.push(label)
    return true
  }

  let includesMultiView = false
  if (set) {
    add(set.imageAssetId, text.set(set.name))
    includesMultiView = add(set.multiViewAssetId, text.multiView(set.name))
    add(set.topViewAssetId, text.topView(set.name))
  }
  for (const character of characters) {
    add(character.avatarAssetId, text.avatar(character.name))
    const styling = character.look?.assets.find((asset) => asset.role === 'reference')
    add(styling?.assetId, text.styling(character.name))
  }
  return { ids, labels, ...(includesMultiView ? { note: text.multiViewNote } : {}) }
}
