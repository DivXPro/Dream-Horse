import { composePromptLanguage, type DramaContentLanguage } from '@dreamloom/script-core'

export { composePromptLanguage }
export { STORYBOARD_PROMPT_TEXT } from '@dreamloom/script-core'
export type PromptLanguage = DramaContentLanguage | undefined

export function promptLanguageBucket(language: PromptLanguage) {
  return composePromptLanguage(language ?? 'en')
}

export const PROMPT_LANGUAGE_NAMES: Record<DramaContentLanguage, string> = {
  'zh-CN': 'Simplified Chinese',
  en: 'English',
  ja: 'Japanese',
  ru: 'Russian',
  fr: 'French',
  es: 'Spanish',
  pt: 'Brazilian Portuguese',
  ko: 'Korean',
  latin: 'the same Latin-script language as the source screenplay',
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
