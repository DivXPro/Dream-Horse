import type { AgentLocale } from '../../i18n/locale.js'

/**
 * The quick actions the rewrite endpoint accepts. Anything else (including a
 * missing `action`) is treated as `custom` — the model then follows the user
 * instruction alone.
 */
export const REWRITE_ACTIONS = ['polish', 'tighten', 'expand', 'tone', 'translate', 'custom'] as const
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
}

/** Per-action instruction appended to the user message, keyed by locale. */
const ACTION_INSTRUCTIONS: Record<AgentLocale, Record<RewriteAction, string>> = {
  'zh-CN': {
    polish: '润色:提升表达,不改变信息量与篇幅。',
    tighten: '精简:删掉冗余,保留全部信息点。',
    expand: '扩写:补细节与感官描写,不新增情节。',
    tone: '换语气:按用户给定语气改写,语义不变。',
    translate: '翻译:译为目标语言,保留剧本格式与 @人名 标记。',
    custom: '按用户指令改写。',
  },
  en: {
    polish: 'Polish: improve the writing without changing information or length.',
    tighten: 'Tighten: remove redundancy while keeping every information point.',
    expand: 'Expand: add detail and sensory texture without new plot.',
    tone: 'Change tone: rewrite in the requested tone, semantics unchanged.',
    translate: 'Translate: render in the target language, keeping screenplay format and @Name markers.',
    custom: 'Follow the user instruction.',
  },
  ja: {
    polish: '推敲:情報量と長さを変えずに表現を高めます。',
    tighten: '圧縮:冗長さを削り、情報点はすべて残します。',
    expand: '膨らませる:細部と感覚描写を足し、筋書きは増やしません。',
    tone: '語調変更:指定の語調で書き換え、意味は変えません。',
    translate: '翻訳:目標言語に訳し、脚本フォーマットと @名前 を保ちます。',
    custom: 'ユーザーの指示に従って書き換えます。',
  },
  ru: {
    polish: 'Отшлифовать: улучшить изложение, не меняя объём и информацию.',
    tighten: 'Сжать: убрать лишнее, сохранив все смысловые точки.',
    expand: 'Расширить: добавить детали и чувственную фактуру без новой сюжетной информации.',
    tone: 'Сменить тон: переписать в заданном тоне, не меняя смысл.',
    translate: 'Перевести: на целевой язык, сохранив формат сценария и маркеры @Имя.',
    custom: 'Следовать указанию пользователя.',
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
