import type { DramaContentLanguage } from '@dreamloom/script-core'

/** The language bucket that prompt scaffolding can be written in. */
export type PromptLanguage = DramaContentLanguage | undefined

/**
 * `latin` means the script's exact language was not identified (French,
 * Spanish, ...). English is a readable scaffold; the creative text itself is
 * never translated by the deterministic composer.
 */
export function promptLanguageBucket(language: PromptLanguage): 'zh-CN' | 'en' | 'ja' | 'ru' | 'ko' {
  switch (language) {
    case 'zh-CN':
    case 'en':
    case 'ja':
    case 'ru':
    case 'ko':
      return language
    default:
      return 'en'
  }
}

export const PROMPT_LANGUAGE_NAMES: Record<DramaContentLanguage, string> = {
  'zh-CN': 'Simplified Chinese',
  en: 'English',
  ja: 'Japanese',
  ru: 'Russian',
  ko: 'Korean',
  latin: 'the same Latin-script language as the source screenplay',
}

export function composePromptLanguage(language: PromptLanguage): 'zh-CN' | 'en' | 'ja' | 'ru' | 'ko' {
  return language === undefined ? 'zh-CN' : promptLanguageBucket(language)
}

export const IMAGE_BRIEF_LABELS = {
  'zh-CN': {
    artStyle: '美术风格',
    set: '布景',
    characters: '角色',
    reference: '参考图',
    shot: '镜头',
    note: '规划说明',
    content: '内容',
  },
  en: {
    artStyle: 'Art style',
    set: 'Set',
    characters: 'Characters',
    reference: 'Reference image',
    shot: 'Shot',
    note: 'Planning note',
    content: 'Content',
  },
  ja: {
    artStyle: '美術スタイル',
    set: 'セット',
    characters: '人物',
    reference: '参考画像',
    shot: 'カット',
    note: '計画メモ',
    content: '内容',
  },
  ru: {
    artStyle: 'Художественный стиль',
    set: 'Декорация',
    characters: 'Персонажи',
    reference: 'Референс',
    shot: 'Кадр',
    note: 'Примечание по плану',
    content: 'Содержание',
  },
  ko: {
    artStyle: '아트 스타일',
    set: '세트',
    characters: '인물',
    reference: '참고 이미지',
    shot: '샷',
    note: '기획 메모',
    content: '내용',
  },
} as const

export const VIDEO_BRIEF_LABELS = {
  'zh-CN': {
    ...IMAGE_BRIEF_LABELS['zh-CN'],
    styling: '造型',
    camera: '镜头',
    timeline: '镜头表',
    aspect: '画幅',
    duration: '时长约',
  },
  en: {
    ...IMAGE_BRIEF_LABELS.en,
    styling: 'Styling',
    camera: 'Camera',
    timeline: 'Shot list',
    aspect: 'Aspect ratio',
    duration: 'Duration approx.',
  },
  ja: {
    ...IMAGE_BRIEF_LABELS.ja,
    styling: 'スタイリング',
    camera: 'カメラ',
    timeline: 'カット表',
    aspect: 'アスペクト比',
    duration: '尺',
  },
  ru: {
    ...IMAGE_BRIEF_LABELS.ru,
    styling: 'Грим и костюм',
    camera: 'Камера',
    timeline: 'Список кадров',
    aspect: 'Формат кадра',
    duration: 'Длительность примерно',
  },
  ko: {
    ...IMAGE_BRIEF_LABELS.ko,
    styling: '스타일링',
    camera: '\uCE74\uBA54\uB77C',
    timeline: '샷 목록',
    aspect: '화면 비율',
    duration: '길이 약',
  },
} as const

export const VIDEO_TIMELINE_SUMMARY: Record<
  'zh-CN' | 'en' | 'ja' | 'ru' | 'ko',
  (label: string, count: number, durationSec: number) => string
> = {
  'zh-CN': (label, count, durationSec) => `${label}:${count} 个镜头,共 ${durationSec} 秒。`,
  en: (label, count, durationSec) => `${label}:${count} ${count === 1 ? 'shot' : 'shots'}, ${durationSec}s total.`,
  ja: (label, count, durationSec) => `${label}:${count}カット、計${durationSec}秒。`,
  ru: (label, count, durationSec) => `${label}:кадров — ${count}, общая длительность ${durationSec} с.`,
  ko: (label, count, durationSec) => `${label}:샷 ${count}개, 총 ${durationSec}초.`,
}

export const VIDEO_CAMERA_MOVEMENT = {
  'zh-CN': (movement: string) => `${movement}镜头`,
  en: (movement: string) => `${movement} camera movement`,
  ja: (movement: string) => `${movement}のカメラワーク`,
  ru: (movement: string) => `движение камеры: ${movement}`,
  ko: (movement: string) => `칼메라 이동: ${movement}`,
} as const

export const CHARACTER_PROFILE_LABELS = {
  'zh-CN': { appearance: '形象描述', styling: '服化道描述' },
  en: { appearance: 'Appearance', styling: 'Costume and styling' },
  ja: { appearance: '外見', styling: '衣装・スタイリング' },
  ru: { appearance: 'Внешность', styling: 'Костюм и стиль' },
  ko: { appearance: '외형', styling: '의상 및 스타일링' },
} as const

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

export const AVATAR_COMPOSITION_NOTE: Record<
  'zh-CN' | 'en' | 'ja' | 'ru' | 'ko',
  string
> = {
  'zh-CN':
    '构图:肩部以上的角色头像,面部占据画面主体,清晰呈现五官、脸型、发型与辨识特征,不要生成全身像。避免前景道具、装饰物或大面积发饰遮挡面部,五官与辨识特征须完整可见。',
  en: 'Composition: a shoulders-up character portrait with the face as the main subject. Show the facial features, face shape, hairstyle, and identifying traits clearly. Do not generate a full-body image. Keep the face and identifying traits unobstructed by foreground props, decorations, or large hair ornaments.',
  ja: '構図:肩から上の人物ポートレートで、顔を画面の主役にする。五官・輪郭・髪型・識別できる特徴をはっきり写し、全身像にはしない。前景の小道具・装飾・大きな髪飾りで顔や特徴を隠さない。',
  ru: 'Композиция: портрет персонажа по плечи, лицо занимает основную часть кадра. Черты, форма лица, причёска и узнаваемые особенности должны быть хорошо видны. Не создавайте изображение в полный рост. Не закрывайте лицо предметами, декорациями или крупными украшениями на волосах.',
  ko: '구도: 어깨 위 인물 초상화로 얼굴이 화면의 주체가 되어야 한다. 이목구비, 얼굴형, 헤어스타일과 식별 특징을 선명하게 보여 주고 전신 이미지는 만들지 않는다. 전경 소품, 장식, 큰 머리 장식으로 얼굴과 특징을 가리지 않는다.',
}

export const STORYBOARD_SKETCH_PROMPT = {
  'zh-CN': '绘制一张影视拍摄用的黑白石墨铅笔分镜草图。遵循指定的景别、机位、人物走位与视线，空镜保持无人。用清晰的轮廓、透视、有节制的排线和灰阶组织前中后景与光影，保留能交代环境和动作的布景、道具与表情细节。参考图用于人物、道具和空间的连续性，统一转为铅笔画法。只输出铺满画幅的单个镜头，不加圈注、镜号、红色边框、文字、水印或分格。',
  en: 'Draw one monochrome graphite pencil storyboard frame for film production. Follow the specified framing, camera angle, blocking, and eyelines. Keep unoccupied shots free of people. Use clear silhouettes, perspective, controlled hatching, and gray values to establish depth and lighting. Show enough setting, prop, and expression detail to read the action while retaining the feel of a working sketch. Use references for character, prop, and spatial continuity, rendering them in pencil. Fill the canvas with one shot. Omit circled annotations, shot numbers, red borders, text, watermarks, and panel grids.',
  ja: '撮影用の絵コンテを、黒鉛鉛筆によるモノクロのスケッチで一枚描く。指定された画角とカメラ位置、人物の動きと視線を守り、無人のショットには人物を入れない。明快な輪郭、遠近法、控えめなハッチングと濃淡で奥行きと光を表し、場所と動作が読み取れる程度に背景、小道具、表情を描く。参照画像は人物、小道具、空間の連続性に使い、描画は鉛筆に統一する。一つのショットで画面全体を埋め、丸囲み注記、ショット番号、赤い枠線、文字、透かし、コマ割りは入れない。',
  ru: 'Нарисуй один монохромный кадр съёмочной раскадровки графитным карандашом. Соблюдай заданную крупность плана, ракурс, расположение персонажей и направление взгляда. В безлюдных кадрах не добавляй людей. Передай глубину и освещение чёткими силуэтами, перспективой, умеренной штриховкой и серыми тонами. Дай ровно столько деталей среды, реквизита и мимики, чтобы прочитать действие. Используй референсы для согласованности персонажей, реквизита и пространства. Заполни холст одним кадром без обведённых пометок, номеров, красных рамок, текста, водяных знаков и сетки.',
  ko: '영화 촬영용 단일 스토리보드 컷을 흑백 흑연 연필로 그린다. 지정된 샷 크기, 카메라 각도, 인물 동선과 시선을 따르고, 인물이 없는 컷에는 사람을 추가하지 않는다. 명확한 실루엣, 원근, 절제된 해칭과 명암으로 공간의 깊이와 조명을 표현한다. 동작과 장소를 읽을 수 있게 배경, 소품, 표정을 적절히 묘사한다. 참고 이미지는 인물, 소품, 공간의 연속성에 사용하고 연필로 다시 그린다. 화면을 한 컷으로 채우고 원형 주석, 컷 번호, 붉은 테두리, 글자, 워터마크, 분할 격자는 넣지 않는다.',
} as const
