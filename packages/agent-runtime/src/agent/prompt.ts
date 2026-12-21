import { readFileSync } from 'node:fs'
import type { AgentLocale } from '../i18n/locale.js'
import type { DramaContentLanguage } from '@dreamloom/script-core'
import { agentDisplayName, DEFAULT_AGENT_PROFILE } from '../profile.js'
import { defaultAgentSkillsDir, discoverAgentSkills } from './skills.js'
import type { AgentCreativeSkillPaths, AgentPluginSkill } from './skills.js'
import { buildTodoListPolicy } from './todo-list.js'
import * as en from './prompts/en.js'
import * as ja from './prompts/ja.js'
import * as ru from './prompts/ru.js'
import * as zhCN from './prompts/zh-CN.js'

type PersonaCopy = {
  buildPersona: (quotedName: string, replyLanguage?: string) => string
  GUIDE_FILES: readonly (readonly [string, string])[]
  SKILLS_SECTION_HEADER: string
  SKILLS_SECTION_INSTRUCTION: string
  CONTEXT_SECTION_HEADER: string
}

const PROMPTS: Partial<Record<AgentLocale, PersonaCopy>> = {
  'zh-CN': zhCN,
  en,
  ja,
  ru,
}

const REPLY_LANGUAGES: Partial<Record<AgentLocale, string>> = {
  fr: 'French',
  es: 'Spanish',
  pt: 'Brazilian Portuguese',
  ko: 'Korean',
}

const TODO_SECTION_HEADERS: Partial<Record<AgentLocale, string>> = {
  'zh-CN': '任务计划',
  en: 'Task plan',
}

const CONTENT_LANGUAGE_NAMES: Partial<Record<
  AgentLocale,
  Record<DramaContentLanguage, string>
>> & { en: Record<DramaContentLanguage, string> } = {
  'zh-CN': {
    'zh-CN': '中文',
    en: '英文（English）',
    ja: '日文（日本語）',
    ru: '俄文（Русский）',
    fr: '法文（Français）',
    es: '西班牙文（Español）',
    pt: '巴西葡萄牙文（Português）',
    ko: '韩文（한국어）',
    latin: '拉丁字母语言（如英文、法文、西班牙文）',
  },
  en: {
    'zh-CN': 'Chinese (Simplified)',
    en: 'English',
    ja: 'Japanese',
    ru: 'Russian',
    fr: 'French',
    es: 'Spanish',
    pt: 'Brazilian Portuguese',
    ko: 'Korean',
    latin: 'a Latin-script language (such as English, French, or Spanish)',
  },
  ja: {
    'zh-CN': '中国語',
    en: '英語',
    ja: '日本語',
    ru: 'ロシア語',
    fr: 'フランス語',
    es: 'スペイン語',
    pt: 'ブラジルポルトガル語',
    ko: '韓国語',
    latin: 'ラテン文字の言語（英語・フランス語・スペイン語など）',
  },
  ru: {
    'zh-CN': 'китайский',
    en: 'английский',
    ja: 'японский',
    ru: 'русский',
    fr: 'французский',
    es: 'испанский',
    pt: 'бразильский португальский',
    ko: 'корейский',
    latin: 'язык с латинской письменностью (например, английский, французский или испанский)',
  },
}

const CONTENT_LANGUAGE_RULES: Partial<Record<AgentLocale, (language: string) => string>> & {
  en: (language: string) => string
} = {
  'zh-CN': (language) => `## 创作内容语言

本剧目的剧本主要语言是${language}。本剧目所有创作产物——包括剧本正文、分镜描述、制片分镜文本、角色/布景/道具描述，以及由此编写的生图/生视频提示词——都必须统一使用${language}，并在全剧保持一致。用户的操作指令、对话语言或界面语言不得改变创作内容的语言。对话与结果回执仍使用界面语言，只有创作产物跟随剧本语言。

只有当用户明确要求某一部分改用另一种语言生成时（无论在本条消息还是本轮创作要求中），才按用户指定的语言处理该部分。`,
  en: (language) => `## Creative content language

The drama's screenplay is written primarily in ${language}. All creative output for this drama — including screenplay text, storyboard shot descriptions, production shot text, character/set/prop descriptions, and any image/video prompts derived from them — must be written in ${language} and stay consistent across the whole drama. The language of the user's instruction, the chat reply, or the UI must not change the language of creative content. Conversation and result receipts stay in the UI language; only creative artifacts follow the screenplay language.

Only when the user explicitly asks for a specific part to be generated in another language — in this message or as an ongoing instruction for the work — should that part use the requested language.`,
  ja: (language) => `## 創作内容の言語

この作品の脚本の主要言語は${language}です。脚本本文、絵コンテのカット説明、制作カットのテキスト、人物・ロケーション・小道具の説明、およびそれらから作る画像生成・動画生成のプロンプトを含む、この作品のすべての創作物は${language}で統一してください。ユーザーの指示、会話の返答、UI の言語によって創作物の言語を変えてはいけません。会話と結果報告は UI の言語のままにし、創作物だけが脚本の言語に従います。

ユーザーが、特定の部分だけ別の言語で生成するよう明示した場合（現在のメッセージでも、この作業についての継続的な指示でも）に限り、その部分だけ指定された言語を使います。`,
  ru: (language) => `## Язык творческого содержания

Основной язык сценария этого проекта — ${language}. Все творческие результаты по этому проекту — текст сценария, описания кадров раскадровки, текст производственных кадров, описания персонажей, локаций и реквизита, а также промпты для генерации изображений и видео на их основе — должны быть написаны на языке ${language} и оставаться единообразными во всём проекте. Язык инструкции пользователя, ответа в чате или интерфейса не должен менять язык творческого содержания. Общение и короткие отчёты остаются на языке интерфейса; язык сценария применяется только к творческим результатам.

Только если пользователь явно попросил создать определённую часть на другом языке — в текущем сообщении или как постоянное указание для этой работы, — эта часть должна быть на запрошенном языке.`,
}

/** A hard, request-scoped rule that keeps every creative artifact in the drama's language. */
export function buildContentLanguageDirective(
  locale: AgentLocale,
  language: DramaContentLanguage,
): string {
  const rule = CONTENT_LANGUAGE_RULES[locale] ?? CONTENT_LANGUAGE_RULES.en
  const names = CONTENT_LANGUAGE_NAMES[locale] ?? CONTENT_LANGUAGE_NAMES.en
  return rule(names[language])
}

/**
 * Read a guide file, falling back by language: a locale-specific file, then the
 * English copy, then the Chinese original. ja/ru personas deliberately point at
 * `*.en.md`, so this chain only matters if a translated guide is added later.
 */
function readGuide(file: string, skillsDir: URL): string | undefined {
  const read = (name: string): string | undefined => {
    try {
      return readFileSync(new URL(`system/${name}`, skillsDir), 'utf8').trim()
    } catch {
      return undefined
    }
  }
  const direct = read(file)
  if (direct !== undefined) return direct
  const base = file.replace(/\.(?:en|ja|ru)\.md$/, '.md')
  for (const fallback of new Set([`${base.replace(/\.md$/, '')}.en.md`, base])) {
    const body = read(fallback)
    if (body !== undefined) {
      console.warn(`[agent] localized guide file unavailable, falling back: ${file} -> ${fallback}`)
      return body
    }
  }
  console.warn(`[agent] guide file missing, skipped: ${file}`)
  return undefined
}

export function buildAgentSystemPrompt(
  skillsDir: URL = defaultAgentSkillsDir(),
  locale: AgentLocale = 'zh-CN',
  agentName: string = DEFAULT_AGENT_PROFILE.name,
  creativeSkills?: AgentCreativeSkillPaths,
  plugins?: readonly AgentPluginSkill[],
): string {
  const copy = PROMPTS[locale] ?? en
  const sections = [copy.buildPersona(JSON.stringify(agentDisplayName(agentName, locale)), REPLY_LANGUAGES[locale])]
  sections.push(`## ${TODO_SECTION_HEADERS[locale] ?? TODO_SECTION_HEADERS.en}\n\n${buildTodoListPolicy(locale)}`)
  for (const [file, title] of copy.GUIDE_FILES) {
    const body = readGuide(file, skillsDir)
    if (body !== undefined) sections.push(`## ${title}\n\n${body}`)
  }
  const skills = discoverAgentSkills(skillsDir, locale, creativeSkills, plugins)
    .filter(({ id }) => !copy.GUIDE_FILES.some(([file]) => file.startsWith(`${id}/`)))
  if (skills.length > 0) {
    const catalog = skills.map((skill) => `- [${skill.group}] ${skill.id} (version ${skill.version}): ${skill.description}`).join('\n')
    sections.push(`## ${copy.SKILLS_SECTION_HEADER}\n\n${copy.SKILLS_SECTION_INSTRUCTION}\n\n${catalog}`)
  }
  return sections.join('\n\n')
}

/** Per-locale title of the request-scoped「用户当前状态」section appended by the chat route. */
export function contextSectionHeader(locale: AgentLocale): string {
  return (PROMPTS[locale] ?? en).CONTEXT_SECTION_HEADER
}
