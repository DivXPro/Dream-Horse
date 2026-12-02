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
    '构图:人类角色采用头肩特写，画面下缘止于锁骨附近，以面部为主体，使用无渐变、纹理和环境元素的纯色背景。明确为成年人时，肩颈自然露出，画面中无可见衣领、肩带或衣物。未成年或年龄不明确时，保持得体着装。非人类角色按其形态和设定选择构图、背景与装束。清晰呈现角色的辨识特征，避免道具或装饰遮挡。',
  en: 'Composition: a shoulders-up close-up for human characters, with the face as the focal point and the lower edge near the collarbones. Use a solid-color background without gradients, textures, or scenery. For clearly adult humans, show bare shoulders and neck with no visible collar, straps, or clothing in frame. Use appropriate clothing for minors and characters of unclear age. For non-human characters, adapt the framing, background, and attire to their form and established design. Keep identifying features clearly visible and unobstructed.',
  ja: '構図:人間キャラクターは顔を中心に鎖骨付近までのクローズアップにし、グラデーションや模様、風景のない単色の背景を使う。成人と明確に分かる場合は肩と首を自然に見せ、襟・肩紐・衣服は画面に入れない。未成年や年齢不明の場合は適切な服装にする。人間以外のキャラクターは、その形態と設定に合わせて構図、背景、装いを選ぶ。識別できる特徴を隠さず、はっきり見せる。',
  ru: 'Композиция: для людей — крупный портрет с лицом в центре и нижней границей кадра у ключиц. Используй однотонный фон без градиента, фактуры и деталей окружения. Для явно взрослых людей покажи открытые плечи и шею без видимых воротников, бретелей и одежды. Для несовершеннолетних и персонажей неопределённого возраста выбери подходящую одежду. Для нечеловеческих персонажей подбери кадрирование, фон и одежду с учётом их формы и образа. Покажи отличительные признаки чётко и без перекрытий.',
  ko: '구도: 인간 캐릭터는 얼굴을 중심으로 쇄골 부근까지 담는 머리와 어깨 클로즈업을 사용한다. 배경은 그라데이션, 질감, 배경 풍경이 없는 단색으로 한다. 성인임이 분명하면 어깨와 목을 자연스럽게 드러내고 옷깃, 어깨끈, 의복은 화면에 보이지 않게 한다. 미성년자나 나이가 불분명한 인물은 적절한 옷을 입힌다. 비인간 캐릭터는 형태와 설정에 맞게 구도, 배경과 복장을 정한다. 식별 특징이 가려지지 않도록 선명하게 표현한다.',
}

export const STORYBOARD_SKETCH_PROMPT = {
  'zh-CN': '绘制一张影视拍摄用的黑白粗粝手绘构图草稿，像快速交代调度的工作分镜，不是精描素描。画面优先交代整体构图、机位、人物姿态、位置、画面方向、视线和前中后景关系，并让头部、身体和道具的比例准确。人物用松散的轮廓和简化体块表现，面部只保留朝向和视线，发型与服装只留可辨识的剪影，不刻画五官、衣褶和面料纹理。环境用少量透视线和块面标出空间、通道与道具位置，省略建筑装饰和表面细节。光影只用二到三档浅灰块面交代光源和遮挡，保留少量轻淡的起稿线和复线；轮廓可以松，位置、比例和视线必须准确，不追求细密排线、渐变、厚涂或完成度。参考图只用于人物、道具和空间的连续性，统一转成粗糙草稿，不照搬细节。只输出铺满画幅的单个镜头，空镜保持无人，不加圈注、镜号、红色边框、文字、水印或分格。',
  en: 'Draw one rough black-and-white hand-drawn blocking sketch for film production, like a fast working storyboard that clarifies staging. It is not a refined graphite drawing. Prioritize overall composition, camera position, pose, placement, screen direction, eyelines, and foreground-background relationships, with accurate head, body, and prop proportions. Use loose contours and simplified masses for people. Keep faces to direction and eyeline only; reduce hair and costume to recognizable silhouettes without detailed features, folds, or fabric texture. Establish the setting with a few perspective lines and broad shapes that mark space, pathways, and prop placement, omitting architectural ornament and surface detail. Indicate light with only two or three broad light-gray values, keeping a few faint construction or doubled lines. Contours may be loose, but placement, proportion, and eyelines must be accurate. Do not aim for fine hatching, gradients, heavy shading, or finish. Use references only for continuity of people, props, and space, simplifying them into the same coarse sketch. Fill the canvas with one shot, keep unoccupied shots free of people, and omit circled annotations, shot numbers, red borders, text, watermarks, and panel grids.',
  ja: '撮影用の白黒で粗い手描きのブロッキングスケッチを一枚描く。演出を素早く伝える作業用絵コンテであり、仕上げた鉛筆画ではない。全体の構図、カメラ位置、人物の姿勢と配置、画面方向、視線、前中後景の関係を優先し、頭部、身体、小道具の比率を正確にする。人物は緩い輪郭と単純な塊で表し、顔は向きと視線だけを残す。髪と衣装は識別できるシルエットに留め、五官、衣褶、布地の質感は描き込まない。環境は少数の透視線と大きな面で空間、通路、小道具の位置を示し、建築装飾や表面の細部は省く。光は二、三階調の淡い灰色の面だけで示し、薄い下書き線や重ね線を少数残す。輪郭は緩くてよいが、配置、比率、視線は正確にする。細かいハッチング、グラデーション、厚塗り、完成度は目指さない。参照画像は人物、小道具、空間の連続性だけに使い、同じ粗いスケッチに単純化する。画面全体を一つのショットで満たし、無人のショットには人物を入れず、丸囲み注記、ショット番号、赤い枠線、文字、透かし、コマ割りは入れない。',
  ru: 'Нарисуй один грубый черно-белый ручной блокинговый эскиз для киносъёмки, похожий на быструю рабочую раскадровку, которая объясняет мизансцену. Это не детализированный графитный рисунок. Сначала передай общую композицию, положение камеры, позы, расстановку, экранное направление, линии взгляда и отношения переднего, среднего и дальнего планов; соблюдай пропорции головы, тела и реквизита. Людей рисуй свободными контурами и упрощёнными массами. В лицах оставляй только направление и линию взгляда; волосы и костюм своди к узнаваемым силуэтам без черт лица, складок и фактуры ткани. Обозначай пространство несколькими перспективными линиями и крупными формами, показывая проходы и место реквизита, но опуская архитектурный декор и мелкие поверхности. Свет передавай только двумя или тремя крупными светло-серыми пятнами, сохрани несколько бледных линий построения и повторных линий. Контуры могут быть свободными, но расположение, пропорции и линии взгляда должны быть точными. Не стремись к мелкой штриховке, градиентам, плотной тушевке или законченности. Референсы используй только для непрерывности людей, реквизита и пространства и упрощай их в той же грубой манере. Заполни холст одним кадром, в безлюдных кадрах не добавляй людей и не рисуй обведённые пометки, номера, красные рамки, текст, водяные знаки или сетку.',
  ko: '영화 촬영용 흑백의 거친 수작업 블로킹 스케치를 한 장 그린다. 연출을 빠르게 전달하는 작업용 스토리보드이며 완성도 높은 연필화가 아니다. 전체 구도, 카메라 위치, 인물의 자세와 배치, 화면 방향, 시선, 전경과 배경의 관계를 우선하고 머리, 몸, 소품의 비율을 정확히 맞춘다. 인물은 느슨한 윤곽과 단순한 덩어리로 표현하고 얼굴은 방향과 시선만 남긴다. 머리카락과 의상은 알아볼 수 있는 실루엣으로 줄이고 이목구비, 옷 주름, 천 질감은 그리지 않는다. 배경은 소수의 원근선과 큰 면으로 공간, 통로, 소품 위치를 표시하고 건축 장식과 표면 디테일은 생략한다. 빛은 두세 단계의 옅은 회색 면으로만 표현하고 흐린 밑그림 선과 겹친 선을 조금 남긴다. 윤곽은 느슨해도 배치, 비율, 시선은 정확해야 한다. 촘촘한 해칭, 그라데이션, 두꺼운 명암, 완성도는 추구하지 않는다. 참고 이미지는 인물, 소품, 공간의 연속성에만 사용하고 같은 거친 스케치로 단순화한다. 화면을 한 컷으로 채우고 인물이 없는 컷에는 사람을 넣지 않으며 원형 주석, 컷 번호, 붉은 테두리, 글자, 워터마크, 분할 격자는 넣지 않는다.',
} as const

export const STORYBOARD_SKETCH_CAMERA_ARROWS = {
  'zh-CN': '仅按镜头明确指定的摄影机运动或光学变焦叠加红色运镜箭头。箭头是覆盖在线稿上的分镜标注，也是唯一的彩色元素。箭头沿画缘或在留白处从起幅指向落幅，避开脸、手和关键道具。水平摇、甩镜和上下摇用沿相应画缘的浅弧箭头。横移、跟拍和升降用沿路径的直箭头，纵深跟拍按透视绘制。推近用指向画内纵深的透视箭头，拉远用指向画外近端的透视箭头。环绕和滚转用符合方向的弧箭头。光学变焦用四角箭头，放大向内、缩小向外。复合运镜优先标主运动。固定镜头、只有人物或道具运动、单独转焦、无行进方向的手持晃动、方向不明或未指定运镜时，不画任何箭头。不要沿用参考图里的箭头。',
  en: 'Overlay red camera arrows only for specified camera travel, rotation, or optical zoom. Red is reserved for these graphic annotations. Place them near the frame edges or in open space, pointing from opening to closing framing and clear of faces, hands, and key props. Use shallow curves along the corresponding edges for pans, whip pans, and tilts. Use straight arrows along the path for trucking, tracking, and vertical moves, in perspective for tracking into depth. For a dolly in, point a perspective arrow into depth. For a dolly out, point it toward the near edge. Use directional curves for arcs, orbits, and rolls. For optical zoom, point four corner arrows inward for zoom in and outward for zoom out. Prioritize the main move. Draw no arrows for static shots, subject-only motion, standalone focus pulls, handheld shake without directional travel, or missing or unclear movement directions. Ignore arrows in reference images.',
  ja: '明示されたカメラの移動、回転、光学ズームにだけ赤い矢印を重ねる。赤はこの注記にのみ使う。顔、手、重要な小道具を避け、画面の端か余白に開始構図から終了構図へ向けて描く。パン、ウィップパン、ティルトは対応する縁に浅い弧、横移動、追従、昇降は経路に沿う直線矢印とし、奥行き方向への追従には遠近をつける。ドリーインは奥へ、ドリーアウトは手前の縁へ向かう遠近のついた矢印を使う。回り込みとロールは回転方向に沿う弧を使う。光学ズームは四隅の矢印をズームインなら内向き、ズームアウトなら外向きにする。複合動作では主な動きを優先する。固定、人物や物だけの動き、ピント移動のみ、進行方向のない手持ちの揺れ、方向が不明な場合は矢印を描かない。参照画像の矢印は写さない。',
  ru: 'Добавляй красные стрелки только для явно заданного перемещения или поворота камеры либо оптического зума. Красный цвет используется только для этих графических пометок. Размещай стрелки у края или на свободном месте от начальной композиции к конечной, не закрывая лица, руки и важный реквизит. Для панорамирования, резкой панорамы и наклона используй пологие дуги у соответствующих краёв. Для бокового движения, сопровождения и подъёма или спуска используй прямые стрелки по траектории, с перспективой при движении в глубину. Наезд показывай перспективной стрелкой в глубину, отъезд — к ближнему краю. Для облёта и вращения кадра используй дугу по направлению движения. При оптическом приближении направь четыре угловые стрелки внутрь, при отдалении — наружу. Отмечай прежде всего основное движение. Не рисуй стрелки в статичном кадре, при движении только персонажей или предметов, при одном переводе фокуса, дрожании ручной камеры без перемещения или при неясном направлении. Не копируй стрелки с референсов.',
  ko: '명시된 카메라 이동, 회전 또는 광학 줌에만 빨간 화살표를 덧그린다. 빨간색은 이 그래픽 표시에만 쓴다. 얼굴, 손, 주요 소품을 가리지 않도록 프레임 가장자리나 여백에 시작 구도에서 끝 구도로 향하게 놓는다. 팬, 휩 팬, 틸트는 해당 가장자리에 완만한 곡선 화살표를 쓴다. 좌우 이동, 추적, 상승과 하강은 경로를 따라 직선 화살표로 표시하고 깊이 방향의 추적은 원근으로 표현한다. 달리 인은 화면 안쪽 깊이로, 달리 아웃은 가까운 가장자리로 향하는 원근 화살표를 쓴다. 선회와 롤은 이동 방향의 곡선으로 그린다. 광학 줌 인은 네 모서리 화살표를 안쪽으로, 줌 아웃은 바깥쪽으로 향하게 한다. 복합 동작은 주된 움직임을 우선한다. 고정 숏, 인물이나 소품만 움직이는 숏, 초점 전환만 있는 숏, 이동 방향 없는 핸드헬드 흔들림, 이동 방향이 명확하지 않은 숏에는 화살표를 그리지 않는다. 참고 이미지의 화살표는 옮기지 않는다.',
} as const
