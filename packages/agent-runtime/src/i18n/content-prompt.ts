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

export const STORYBOARD_SKETCH_CAMERA_ARROWS = {
  'zh-CN': '仅按镜头明确指定的摄影机运动或光学变焦叠加红色运镜箭头。箭头是覆盖在线稿上的分镜标注，也是唯一的彩色元素。箭头沿画缘或在留白处从起幅指向落幅，避开脸、手和关键道具。水平摇、甩镜和上下摇用沿相应画缘的浅弧箭头。横移、跟拍和升降用沿路径的直箭头，纵深跟拍按透视绘制。推近用指向画内纵深的透视箭头，拉远用指向画外近端的透视箭头。环绕和滚转用符合方向的弧箭头。光学变焦用四角箭头，放大向内、缩小向外。复合运镜优先标主运动。固定镜头、只有人物或道具运动、单独转焦、无行进方向的手持晃动、方向不明或未指定运镜时，不画任何箭头。不要沿用参考图里的箭头。',
  en: 'Overlay red camera arrows only for specified camera travel, rotation, or optical zoom. Red is reserved for these graphic annotations. Place them near the frame edges or in open space, pointing from opening to closing framing and clear of faces, hands, and key props. Use shallow curves along the corresponding edges for pans, whip pans, and tilts. Use straight arrows along the path for trucking, tracking, and vertical moves, in perspective for tracking into depth. For a dolly in, point a perspective arrow into depth. For a dolly out, point it toward the near edge. Use directional curves for arcs, orbits, and rolls. For optical zoom, point four corner arrows inward for zoom in and outward for zoom out. Prioritize the main move. Draw no arrows for static shots, subject-only motion, standalone focus pulls, handheld shake without directional travel, or missing or unclear movement directions. Ignore arrows in reference images.',
  ja: '明示されたカメラの移動、回転、光学ズームにだけ赤い矢印を重ねる。赤はこの注記にのみ使う。顔、手、重要な小道具を避け、画面の端か余白に開始構図から終了構図へ向けて描く。パン、ウィップパン、ティルトは対応する縁に浅い弧、横移動、追従、昇降は経路に沿う直線矢印とし、奥行き方向への追従には遠近をつける。ドリーインは奥へ、ドリーアウトは手前の縁へ向かう遠近のついた矢印を使う。回り込みとロールは回転方向に沿う弧を使う。光学ズームは四隅の矢印をズームインなら内向き、ズームアウトなら外向きにする。複合動作では主な動きを優先する。固定、人物や物だけの動き、ピント移動のみ、進行方向のない手持ちの揺れ、方向が不明な場合は矢印を描かない。参照画像の矢印は写さない。',
  ru: 'Добавляй красные стрелки только для явно заданного перемещения или поворота камеры либо оптического зума. Красный цвет используется только для этих графических пометок. Размещай стрелки у края или на свободном месте от начальной композиции к конечной, не закрывая лица, руки и важный реквизит. Для панорамирования, резкой панорамы и наклона используй пологие дуги у соответствующих краёв. Для бокового движения, сопровождения и подъёма или спуска используй прямые стрелки по траектории, с перспективой при движении в глубину. Наезд показывай перспективной стрелкой в глубину, отъезд — к ближнему краю. Для облёта и вращения кадра используй дугу по направлению движения. При оптическом приближении направь четыре угловые стрелки внутрь, при отдалении — наружу. Отмечай прежде всего основное движение. Не рисуй стрелки в статичном кадре, при движении только персонажей или предметов, при одном переводе фокуса, дрожании ручной камеры без перемещения или при неясном направлении. Не копируй стрелки с референсов.',
  ko: '명시된 카메라 이동, 회전 또는 광학 줌에만 빨간 화살표를 덧그린다. 빨간색은 이 그래픽 표시에만 쓴다. 얼굴, 손, 주요 소품을 가리지 않도록 프레임 가장자리나 여백에 시작 구도에서 끝 구도로 향하게 놓는다. 팬, 휩 팬, 틸트는 해당 가장자리에 완만한 곡선 화살표를 쓴다. 좌우 이동, 추적, 상승과 하강은 경로를 따라 직선 화살표로 표시하고 깊이 방향의 추적은 원근으로 표현한다. 달리 인은 화면 안쪽 깊이로, 달리 아웃은 가까운 가장자리로 향하는 원근 화살표를 쓴다. 선회와 롤은 이동 방향의 곡선으로 그린다. 광학 줌 인은 네 모서리 화살표를 안쪽으로, 줌 아웃은 바깥쪽으로 향하게 한다. 복합 동작은 주된 움직임을 우선한다. 고정 숏, 인물이나 소품만 움직이는 숏, 초점 전환만 있는 숏, 이동 방향 없는 핸드헬드 흔들림, 이동 방향이 명확하지 않은 숏에는 화살표를 그리지 않는다. 참고 이미지의 화살표는 옮기지 않는다.',
} as const
