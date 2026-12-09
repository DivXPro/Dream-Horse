import { stripCharacterPresentationLine } from '@dreamloom/script-core'
import type { CharacterLookAsset, DramaContentLanguage } from '@dreamloom/script-core'
import type { LocalizedText } from '@dreamloom/agent-runtime/i18n/localized'
import {
  PROMPT_LANGUAGE_NAMES,
  VIDEO_BRIEF_LABELS,
  VIDEO_CAMERA_MOVEMENT,
  VIDEO_TIMELINE_SUMMARY,
  composePromptLanguage,
} from '@dreamloom/agent-runtime/i18n/content-prompt'

/**
 * Prompt composition — the agent layer of video generation (Laper-style: the
 * client ships structured materials, the server synthesizes the final prompt).
 *
 * `TemplateComposer` is the deterministic offline default; when a MiniMax key
 * is configured, `MiniMaxChatComposer` hands the materials + template draft to
 * the chat model (摄影指导 persona) and falls back to the draft on ANY failure
 * — composition must never block the generation pipeline.
 */

/** Structured materials assembled client-side from the CRDT drama. */
export type VideoBriefCharacter = {
  /** Drama character id, used to auto-bind subject/voice resources. */
  characterId?: string
  name: string
  /** @deprecated Compatibility input only; parsed jobs are normalized to look. */
  stylingNote?: string
  /** @deprecated Compatibility input only; parsed jobs are normalized to look. */
  stylingAssetId?: string
  appearance?: string
  bio?: string
  look?: { stylingNote?: string; assets?: CharacterLookAsset[] }
  gender?: string
  age?: number
  occupation?: string
  avatarAssetId?: string
  /** 造型意图(本期只有默认造型参与生成;记录以保留未来语义)。 */
  lookName?: string
}

/** One entry of the roll's shot timeline (文字分镜). */
export type VideoBriefShot = {
  text: string
  durationSec?: number
  shotId?: string
}

export type VideoBrief = {
  /** The shot's action description (user-editable in the dialog). */
  shotDescription: string
  camera: { framing?: string; angle?: string; movement?: string; lens?: string }
  /** @-mentioned characters, in mention order. */
  characters: VideoBriefCharacter[]
  /** The scene's set entity, when the heading names a known one. */
  set: { name: string; description?: string; imageAssetId?: string } | null
  /** 美术风格 (production-level). */
  artStyle?: string
  /** Roll-level shot timeline; present for 胶片级 jobs, absent for per-shot. */
  shots?: VideoBriefShot[]
  /** 与 referenceImageAssetIds 同序的外观参考说明。 */
  references?: string[]
  /** Agent 给出的素材用途与作用范围。 */
  materialUsages?: { assetId?: string; characterId?: string; purpose: string; scope: string }[]
  /** Agent 选择说明或缺参考/能力降级原因。 */
  note?: string
}

export type ComposeInput = {
  /** Provider id, used to select a provider-specific prompt contract. */
  provider?: string
  brief?: VideoBrief | undefined
  /** Language of the drama's creative content, not the UI/chat language. */
  contentLanguage?: DramaContentLanguage | undefined
  /** The user's (possibly edited) prompt text — the 内容 line. */
  prompt: string
  durationSec: number
  aspectRatio: string
}

export type ComposeResult = {
  prompt: string
  /** 'template' | 'minimax-chat' — recorded on the job for audit. */
  engine: string
}

export interface PromptComposer {
  id: string
  compose(input: ComposeInput): Promise<ComposeResult>
}

/** Hard cap so composed prompts stay inside every provider's prompt limit. */
const COMPOSED_PROMPT_MAX = 2000

function clampPrompt(text: string): string {
  const trimmed = text.trim()
  return trimmed.length <= COMPOSED_PROMPT_MAX
    ? trimmed
    : `${trimmed.slice(0, COMPOSED_PROMPT_MAX - 1)}…`
}

/** Deterministic material assembly: 风格 → 场景 → 角色 → 镜头语言/时间轴 → 内容 → 画幅/时长. */
export function templateCompose(input: ComposeInput): ComposeResult {
  const { brief, contentLanguage, prompt, durationSec, aspectRatio } = input
  const language = composePromptLanguage(contentLanguage)
  const labels = VIDEO_BRIEF_LABELS[language]
  const zh = language === 'zh-CN'
  const lines: string[] = []
  if (brief?.artStyle) lines.push(`${labels.artStyle}:${brief.artStyle}`)
  if (brief?.set) {
    const { name, description } = brief.set
    lines.push(`${labels.set}:${name}${description ? `,${description}` : ''}`)
  }
  for (const character of brief?.characters ?? []) {
    const appearance = stripCharacterPresentationLine(character.appearance)
    const parts = [
      character.name,
      appearance,
      character.look?.stylingNote ? `${labels.styling}:${character.look.stylingNote}` : '',
      character.occupation,
    ].filter((part): part is string => typeof part === 'string' && part !== '')
    lines.push(`${labels.characters}:${parts.join(',')}`)
  }
  brief?.references?.forEach((label, index) => lines.push(`${labels.reference} ${index + 1}:${label}`))
  const camera = brief?.camera
  const cameraTerms = [
    camera?.movement ? VIDEO_CAMERA_MOVEMENT[language](camera.movement) : '',
    camera?.framing,
    camera?.angle,
    camera?.lens,
  ].filter((term): term is string => typeof term === 'string' && term !== '')
  if (cameraTerms.length > 0) lines.push(`${labels.camera}:${cameraTerms.join(',')}`)
  // Keep the production beats ahead of reference prose if the prompt needs trimming.
  const timelineLines: string[] = []
  if (brief?.shots && brief.shots.length > 0) {
    const total = brief.shots.every((shot) => shot.durationSec !== undefined)
      ? brief.shots.reduce((sum, shot) => sum + (shot.durationSec ?? 0), 0)
      : durationSec
    timelineLines.push(VIDEO_TIMELINE_SUMMARY[language](labels.timeline, brief.shots.length, total))
    brief.shots.forEach((shot, index) => {
      const timing = shot.durationSec === undefined ? '' : `${shot.durationSec}s `
      timelineLines.push(`${index + 1}. ${timing}${shot.text}`)
    })
  }
  const note = brief?.note ? [`${labels.note}:${brief.note}`] : []
  const content = [
    `${labels.content}:${prompt.trim()}`,
    zh
      ? `${labels.aspect} ${aspectRatio},${labels.duration} ${durationSec} 秒。`
      : `${labels.aspect} ${aspectRatio}, ${labels.duration} ${durationSec}s.`,
  ]
  const draft = [...lines, ...timelineLines, ...note, ...content].join('\n')
  const prioritized = timelineLines.length > 0 && draft.length > COMPOSED_PROMPT_MAX
    ? [...timelineLines, ...content, ...lines, ...note].join('\n')
    : draft
  return { prompt: clampPrompt(prioritized), engine: 'template' }
}

export const templateComposer: PromptComposer = {
  id: 'template',
  compose: async (input) => templateCompose(input),
}

const CHAT_PATH = '/v1/chat/completions'
const DEFAULT_CHAT_BASE = 'https://api.minimaxi.com'
const DEFAULT_TEXT_MODEL = 'MiniMax-M2'
const CHAT_TIMEOUT_MS = 30_000

const SYSTEM_PROMPT =
  '你是影视摄影指导。把给定的分镜材料(美术风格、场景、角色、镜头参数或镜头时间轴、内容草稿)统合成一段连贯、具象、适合视频生成模型的中文提示词。要求:保留全部角色姓名与外观要点,保留运镜/景别/机位/焦距信息;有镜头时间轴时按顺序铺陈各镜头,不新增角色或事件;输出纯文本一段,不超过400字,不要任何解释。'

const SEEDANCE_SYSTEM_PROMPT =
  '你是 Seedance 2.5 视频提示词的叙事段作者。只输出可直接提交的提示词正文,不要标题、代码围栏或解释。要求:以"主体+场景+事件"开头;按镜头编号逐段写画面、动作、表情、景别、机位、运镜和声音;保留全部角色姓名、外观与造型要点,不新增角色或事件;多角色按首次出场顺序描述;有台词时写清说话人和台词,并说明音色、环境音、音效与BGM策略;默认明确"不要字幕";不写画幅、分辨率、视频总时长、seed等参数;不要自行编写"图片N/视频N/音频N"编号,参考素材映射由系统统一追加;若必须引用素材,只能引用系统提供的编号,不得新增。中文不超过500字。'

const VISUAL_STYLE_RULE =
  '仅沿用材料中选定或用户明确指定的美术风格。没有选定或明确指定的美术风格时,直接省略风格描述,不要根据题材、场景或素材推断或补写画风、渲染媒介、调色或风格参考。保留原有的场景光线、人物造型与镜头信息。'
const SHOT_TIMING_RULE =
  '保留镜头材料中提供的时长和用户在描述中注明的时长。缺少单镜时长时只按镜号描述，由视频模型分配时长。'
export const VIDEO_RHYTHM_GUIDANCE: LocalizedText = {
  'zh-CN': '沿用原提示词和时间轴的叙事任务与观众新增的信息，把它们写成可见动作或可听线索。保留对白原句、已有的对白和反应时长，以及段末可见状态。',
  en: 'Carry over the segment’s story purpose and what the audience learns from the source prompt and timeline. Express them as visible actions or audible cues. Keep the original dialogue, any stated time for dialogue and reactions, and the visible end state.',
}
export const VIDEO_PROP_REFERENCE_GUIDANCE: LocalizedText = {
  'zh-CN': '镜头描述或素材用途已确认是同一件道具时，保留首帧中该件道具的位置或持有者、状态及后续移动；独立道具图只补这件道具的外观，数量由镜头决定。仅凭同名或同款不能合并不同实物。',
  en: 'When the shot text or material usage identifies the same physical prop, keep its opening position or holder, condition, and subsequent movement. A separate prop image supplies only that prop’s appearance; the shot determines the number of objects. Matching names or models alone do not identify the same object.',
}

/** The Chinese provider-facing contract plus one language override per drama. */
function composerSystemPrompt(provider: string | undefined, language: DramaContentLanguage | undefined): string {
  const contract = provider === 'seedance' ? SEEDANCE_SYSTEM_PROMPT : SYSTEM_PROMPT
  const base = [contract, VISUAL_STYLE_RULE, SHOT_TIMING_RULE, VIDEO_RHYTHM_GUIDANCE['zh-CN'], VIDEO_PROP_REFERENCE_GUIDANCE['zh-CN']].join('\n\n')
  if (!language || language === 'zh-CN') return base
  const name = PROMPT_LANGUAGE_NAMES[language]
  return `${base}\n\nLanguage override (takes precedence over any Chinese-output requirement above): the final prompt must be written entirely in ${name}. Keep character and entity names verbatim. The materials may use Chinese field labels; those are scaffolding only. Do not translate dialogue into another language; preserve its meaning in ${name}.`
}

export type MiniMaxChatComposerConfig = {
  apiKey: string
  baseUrl?: string
  model?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
}

/**
 * OpenAI-compatible chat composition via MiniMax (domestic base by default).
 * Falls back to the template draft on transport failure, non-2xx, malformed
 * payload, or empty content — `engine` stays 'template' in all those cases.
 */
export function createMiniMaxChatComposer(config: MiniMaxChatComposerConfig): PromptComposer {
  const fetchFn = config.fetchFn ?? fetch
  const base = (config.baseUrl ?? DEFAULT_CHAT_BASE).replace(/\/+$/, '')
  const model = config.model ?? DEFAULT_TEXT_MODEL
  return {
    id: 'minimax-chat',
    async compose(input) {
      const draft = templateCompose(input)
      const systemPrompt = composerSystemPrompt(input.provider, input.contentLanguage)
      try {
        const response = await fetchFn(`${base}${CHAT_PATH}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: systemPrompt },
              {
                role: 'user',
                content: JSON.stringify({
                  材料: input.brief ?? null,
                  画幅: input.aspectRatio,
                  时长秒: input.durationSec,
                  草稿: draft.prompt,
                  ...(input.contentLanguage ? { 输出语言: PROMPT_LANGUAGE_NAMES[input.contentLanguage] } : {}),
                }),
              },
            ],
            max_tokens: 800,
            temperature: 0.7,
          }),
          signal: AbortSignal.timeout(config.timeoutMs ?? CHAT_TIMEOUT_MS),
        })
        if (!response.ok) return draft
        const payload = (await response.json()) as {
          choices?: { message?: { content?: unknown } }[]
        }
        const content = payload.choices?.[0]?.message?.content
        if (typeof content !== 'string' || content.trim() === '') return draft
        return { prompt: clampPrompt(content), engine: 'minimax-chat' }
      } catch {
        return draft
      }
    },
  }
}

/**
 * Composer selection: VIDEO_GEN_COMPOSER=template forces the offline path;
 * otherwise a configured MiniMax key upgrades to chat composition. Default
 * (no key) is the template composer.
 */
export function createVideoGenComposerFromEnv(
  env: Record<string, string | undefined>,
): PromptComposer {
  if (env['VIDEO_GEN_COMPOSER'] === 'template') return templateComposer
  if (env['MINIMAX_API_KEY']) {
    return createMiniMaxChatComposer({
      apiKey: env['MINIMAX_API_KEY'],
      ...(env['MINIMAX_BASE_URL'] ? { baseUrl: env['MINIMAX_BASE_URL'] } : {}),
      ...(env['MINIMAX_TEXT_MODEL'] ? { model: env['MINIMAX_TEXT_MODEL'] } : {}),
    })
  }
  return templateComposer
}
