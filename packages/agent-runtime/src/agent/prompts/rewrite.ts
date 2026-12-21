import type { AgentLocale } from '../../i18n/locale.js'

/**
 * The quick actions the rewrite endpoint accepts. Anything else (including a
 * missing `action`) is treated as `custom` — the model then follows the user
 * instruction alone.
 */
export const REWRITE_ACTIONS = [
  'rephrase', 'tension', 'visual', 'sound',
  'polish', 'tighten', 'expand', 'tone', 'translate', 'custom',
] as const
export type RewriteAction = (typeof REWRITE_ACTIONS)[number]

/**
 * System prompt for one-fragment rewrites: the model must return the fragment
 * and nothing else, so the stream is directly insertable into the screenplay.
 * `@人名` markers are the screenplay's character references — rewriting them
 * would silently break the mention links.
 */
const REWRITE_SYSTEM: Record<AgentLocale, string> = {
  'zh-CN': [
    '你是专业中文编剧的改写助手。只输出改写后的片段,不要解释、不要引号包裹、不要角色名前缀。',
    '输出必须严格替代【选区内待改写文本】:不要复述、包含或改写选区前后文,不要输出整块/整段剧本。',
    '原文中的 @人名 标记必须原样保留,不得翻译或改写。',
    '除「翻译」动作外,改写结果必须与选区内原文使用同一种语言。',
    '台词保持口语与说话节奏;动作行保持现在时、第三人称、可拍摄;括号提示保持短句。',
    '除「扩写」动作外,不得新增情节信息。',
  ].join('\n'),
  en: [
    'You rewrite screenplay fragments. Output only the rewritten fragment — no explanation, no quotes, no character-name prefix.',
    'Your output strictly replaces the selected text. Never repeat, include, or rewrite the text before or after the selection, and never return the whole block or scene.',
    'Keep every @Name mention marker exactly as written; never translate or reword it.',
    'Except for the translate action, the rewritten fragment must stay in the same language as the selected text.',
    'Dialogue stays spoken and rhythmic; action lines stay present tense, third person, shootable; parentheticals stay short.',
    'Except for the expand action, do not add plot information.',
  ].join('\n'),
  ja: [
    '脚本の断片を書き換えるアシスタントです。書き換えた断片だけを出力し、説明・引用符・人物名の前置きは付けません。',
    '出力は「選択範囲内のテキスト」だけを置き換えます。選択範囲の前後を復唱・包含・書き換えたり、ブロック全体や場面全体を出力したりしないでください。',
    '@名前 のマーカーはそのまま保持し、翻訳も改変もしません。',
    '「translate」以外では、書き換え結果は選択範囲の原文と同じ言語にしてください。',
    'セリフは話し言葉のリズムを保ち、ト書きは現在形・三人称・撮影可能な形にし、括弧書きは短く保ちます。',
    '「expand」以外では筋書きの情報を追加しません。',
  ].join('\n'),
  ru: [
    'Вы переписываете фрагменты сценария. Выводите только переписанный фрагмент — без пояснений, кавычек и имени персонажа перед репликой.',
    'Результат должен строго заменять только выделенный текст. Не повторяйте, не включайте и не переписывайте текст до или после выделения; не возвращайте весь блок или сцену.',
    'Маркеры @Имя сохраняйте дословно, не переводите и не изменяйте.',
    'Кроме действия translate, переписанный фрагмент должен оставаться на том же языке, что и выделенный текст.',
    'Реплики остаются разговорными и ритмичными, действия — в настоящем времени, от третьего лица и снимаемыми, ремарки — короткими.',
    'Кроме действия expand, не добавляйте сюжетную информацию.',
  ].join('\n'),
  fr: [
    'Vous réécrivez des extraits de scénario. Renvoyez uniquement le passage réécrit, sans explication, guillemets ni nom de personnage ajouté en tête.',
    'Le résultat remplace uniquement le texte sélectionné. Ne recopiez et ne réécrivez ni le contexte autour de la sélection ni le bloc ou la scène entière.',
    'Conservez chaque mention @Nom à l’identique, sans la traduire ni la reformuler.',
    'Sauf pour l’action de traduction, gardez la langue du texte sélectionné.',
    'Gardez des dialogues naturels et rythmés, des descriptions d’action filmables au présent et à la troisième personne, et des indications de jeu brèves.',
    'Sauf pour l’action de développement, n’ajoutez aucun élément d’intrigue.',
  ].join('\n'),
  es: [
    'Reescribes fragmentos de guion. Devuelve solo el fragmento reescrito, sin explicaciones, comillas ni nombres de personajes añadidos al principio.',
    'El resultado sustituye únicamente el texto seleccionado. No repitas, incluyas ni reescribas lo que rodea la selección ni devuelvas el bloque o la escena completos.',
    'Conserva cada mención @Nombre tal como aparece, sin traducirla ni reformularla.',
    'Salvo en la acción de traducir, mantén el idioma del texto seleccionado.',
    'Mantén diálogos naturales y rítmicos, acciones filmables en presente y en tercera persona, e indicaciones entre paréntesis breves.',
    'Salvo en la acción de ampliar, no añadas datos nuevos a la trama.',
  ].join('\n'),
  pt: [
    'Você reescreve trechos de roteiro. Retorne apenas o trecho reescrito, sem explicações, aspas ou nomes de personagens acrescentados no início.',
    'O resultado substitui somente o texto selecionado. Não repita, inclua ou reescreva o contexto antes ou depois da seleção nem retorne o bloco ou a cena inteira.',
    'Mantenha cada menção @Nome exatamente como está, sem traduzir nem reformular.',
    'Exceto na ação de tradução, mantenha o idioma do texto selecionado.',
    'Mantenha diálogos naturais e ritmados, ações filmáveis no presente e em terceira pessoa e indicações entre parênteses curtas.',
    'Exceto na ação de expansão, não acrescente informações à trama.',
  ].join('\n'),
  ko: [
    '각본의 일부를 다시 쓰는 도우미입니다. 설명, 인용 부호, 앞에 덧붙인 인물 이름 없이 다시 쓴 부분만 출력하세요.',
    '출력은 선택한 텍스트만 대체합니다. 선택 범위 앞뒤를 반복하거나 포함하거나 다시 쓰지 말고, 블록이나 장면 전체를 출력하지 마세요.',
    '모든 @이름 태그를 원문 그대로 유지하고 번역하거나 바꾸지 마세요.',
    '번역 작업을 제외하고는 선택한 원문의 언어를 유지하세요.',
    '대사는 자연스러운 구어체와 리듬을 유지하세요. 지문은 현재 시제와 3인칭으로 촬영 가능하게 쓰고, 괄호 지시는 짧게 유지하세요.',
    '확장 작업을 제외하고는 새로운 줄거리 정보를 추가하지 마세요.',
  ].join('\n'),
}

/** Per-action instruction appended to the user message, keyed by locale. */
const ACTION_INSTRUCTIONS: Record<AgentLocale, Record<RewriteAction, string>> = {
  'zh-CN': {
    polish: '润色:提升表达,不改变信息量与篇幅。',
    rephrase: '换一种说法:保持语义不变,重写表达方式。',
    tension: '增强张力:加强冲突、节奏或悬念,不新增情节。',
    visual: '增强画面感:补充可视、可拍摄的细节,不新增情节。',
    sound: '描写声音:补充环境声、音效或声音质感,不新增情节。',
    tighten: '精简:删掉冗余,保留全部信息点。',
    expand: '扩写:补细节与感官描写,不新增情节。',
    tone: '换语气:按用户给定语气改写,语义不变。',
    translate: '翻译:译为目标语言,保留剧本格式与 @人名 标记。',
    custom: '按用户指令改写。',
  },
  en: {
    polish: 'Polish: improve the writing without changing information or length.',
    rephrase: 'Rephrase: say the same thing in a different way, meaning unchanged.',
    tension: 'Add tension: strengthen conflict, pace or suspense without new plot.',
    visual: 'Make it visual: add shootable visual detail without new plot.',
    sound: 'Describe sound: add ambience, effects or sonic texture without new plot.',
    tighten: 'Tighten: remove redundancy while keeping every information point.',
    expand: 'Expand: add detail and sensory texture without new plot.',
    tone: 'Change tone: rewrite in the requested tone, semantics unchanged.',
    translate: 'Translate: render in the target language, keeping screenplay format and @Name markers.',
    custom: 'Follow the user instruction.',
  },
  ja: {
    polish: '推敲:情報量と長さを変えずに表現を高めます。',
    rephrase: '別の言い方:意味を変えずに表現を書き換えます。',
    tension: '緊張感:対立・テンポ・サスペンスを強め、筋書きは増やしません。',
    visual: '映像的に:撮影可能な視覚的細部を足し、筋書きは増やしません。',
    sound: '音を描く:環境音・効果音・音の質感を足し、筋書きは増やしません。',
    tighten: '圧縮:冗長さを削り、情報点はすべて残します。',
    expand: '膨らませる:細部と感覚描写を足し、筋書きは増やしません。',
    tone: '語調変更:指定の語調で書き換え、意味は変えません。',
    translate: '翻訳:目標言語に訳し、脚本フォーマットと @名前 を保ちます。',
    custom: 'ユーザーの指示に従って書き換えます。',
  },
  ru: {
    polish: 'Отшлифовать: улучшить изложение, не меняя объём и информацию.',
    rephrase: 'Перефразировать: сказать то же иначе, не меняя смысл.',
    tension: 'Усилить напряжение: конфликт, темп или саспенс без новой сюжетной информации.',
    visual: 'Сделать образнее: добавить снимаемые визуальные детали без новой сюжетной информации.',
    sound: 'Описать звук: добавить атмосферу, эффекты или звуковую фактуру без новой сюжетной информации.',
    tighten: 'Сжать: убрать лишнее, сохранив все смысловые точки.',
    expand: 'Расширить: добавить детали и чувственную фактуру без новой сюжетной информации.',
    tone: 'Сменить тон: переписать в заданном тоне, не меняя смысл.',
    translate: 'Перевести: на целевой язык, сохранив формат сценария и маркеры @Имя.',
    custom: 'Следовать указанию пользователя.',
  },
  fr: {
    polish: 'Peaufiner le style en conservant les informations et la longueur.',
    rephrase: 'Reformuler en conservant le sens.',
    tension: 'Renforcer la tension, le rythme ou le suspense sans ajouter d’intrigue.',
    visual: 'Ajouter des détails visuels filmables sans ajouter d’intrigue.',
    sound: 'Décrire le son : ajouter ambiance, effets ou texture sonore sans ajouter d’intrigue.',
    tighten: 'Éliminer les redondances en conservant chaque information.',
    expand: 'Ajouter des détails et des sensations sans modifier l’intrigue.',
    tone: 'Adopter le ton demandé en conservant le sens.',
    translate: 'Traduire dans la langue cible en conservant le format du scénario et les mentions @Nom.',
    custom: 'Suivre la consigne de la personne.',
  },
  es: {
    polish: 'Pulir la redacción manteniendo la información y la extensión.',
    rephrase: 'Reformular manteniendo el significado.',
    tension: 'Reforzar el conflicto, el ritmo o el suspense sin añadir trama.',
    visual: 'Añadir detalle visual filmable sin añadir trama.',
    sound: 'Describir el sonido: añadir ambiente, efectos o textura sonora sin añadir trama.',
    tighten: 'Eliminar redundancias y conservar toda la información.',
    expand: 'Añadir detalles y texturas sensoriales sin agregar elementos a la trama.',
    tone: 'Adoptar el tono solicitado manteniendo el significado.',
    translate: 'Traducir al idioma indicado conservando el formato del guion y las menciones @Nombre.',
    custom: 'Seguir la instrucción del usuario.',
  },
  pt: {
    polish: 'Aprimore a redação mantendo as informações e a extensão.',
    rephrase: 'Reformule mantendo o significado.',
    tension: 'Reforce o conflito, o ritmo ou o suspense sem acrescentar trama.',
    visual: 'Acrescente detalhe visual filmável sem acrescentar trama.',
    sound: 'Descreva o som: acrescente ambiente, efeitos ou textura sonora sem acrescentar trama.',
    tighten: 'Corte as redundâncias e preserve todas as informações.',
    expand: 'Acrescente detalhes e descrições sensoriais sem acrescentar elementos à trama.',
    tone: 'Use o tom solicitado e preserve o sentido.',
    translate: 'Traduza para o idioma indicado preservando o formato do roteiro e as menções @Nome.',
    custom: 'Siga a instrução do usuário.',
  },
  ko: {
    polish: '정보와 분량을 유지하면서 표현을 다듬으세요.',
    rephrase: '의미는 유지하고 다른 표현으로 다시 쓰세요.',
    tension: '새로운 사건 없이 갈등, 리듬, 서스펜스를 강화하세요.',
    visual: '새로운 사건 없이 촬영 가능한 시각적 세부를 더하세요.',
    sound: '새로운 사건 없이 환경음, 효과음, 소리 질감을 묘사하세요.',
    tighten: '중복 표현을 덜어 내고 모든 정보를 유지하세요.',
    expand: '새로운 사건을 추가하지 말고 세부 묘사와 감각적 표현을 보강하세요.',
    tone: '의미를 유지하면서 사용자가 요청한 어조로 바꾸세요.',
    translate: '각본 형식과 @이름 태그를 유지하면서 지정된 언어로 번역하세요.',
    custom: '사용자의 지시에 따라 고쳐 쓰세요.',
  },
}

export function buildRewriteSystemPrompt(locale: AgentLocale): string {
  return REWRITE_SYSTEM[locale]
}

export function isRewriteAction(value: unknown): value is RewriteAction {
  return typeof value === 'string' && (REWRITE_ACTIONS as readonly string[]).includes(value)
}

export function actionInstruction(locale: AgentLocale, action: string): string {
  const table = ACTION_INSTRUCTIONS[locale]
  return isRewriteAction(action) ? table[action] : table.custom
}
