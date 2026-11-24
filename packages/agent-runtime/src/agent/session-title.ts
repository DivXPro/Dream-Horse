import { generateText } from 'ai'
import type { LanguageModel, UIMessage } from 'ai'
import type { AgentLocale } from '../i18n/locale.js'

export const SESSION_TITLE_MAX = 30

const TRANSCRIPT_MAX = 4000
const TITLE_TIMEOUT_MS = 8000

const TITLE_SYSTEM: Record<AgentLocale, string> = {
  'zh-CN':
    '你负责为一段创作助手对话起标题。用简体中文概括用户真正想做的事,不超过 20 个字;只输出标题本身,不要引号、句号或解释。',
  en: 'You name creative-assistant conversations. Summarize what the user is actually trying to do in at most 8 words. Output only the title, with no quotes, punctuation, or explanation.',
  ja: '創作アシスタントとの会話にタイトルを付けてください。ユーザーが本当にやりたいことを日本語で 20 文字以内にまとめ、タイトルだけを出力してください。引用符や句読点、説明は不要です。',
  ru: 'Придумайте название для диалога с творческим помощником. Кратко сформулируйте, чего хочет пользователь, не более 8 слов. Выведите только название, без кавычек, знаков препинания и пояснений.',
  fr: 'Donnez un titre à cette conversation avec un assistant créatif. Résumez en français le but de la personne en 8 mots maximum. Écrivez seulement le titre, sans guillemets, ponctuation ni explication.',
  es: 'Pon un título a la conversación con el asistente creativo. Resume en español el objetivo del usuario en un máximo de 8 palabras. Escribe solo el título, sin comillas, puntuación ni explicaciones.',
  pt: 'Dê um título à conversa com o assistente criativo. Resuma em português do Brasil o objetivo do usuário em até 8 palavras. Escreva apenas o título, sem aspas, pontuação ou explicações.',
  ko: '창작 도우미와 나눈 대화에 제목을 붙이세요. 사용자의 목표를 한국어로 20자 이내로 요약하세요. 따옴표, 문장 부호, 설명 없이 제목만 출력하세요.',
}

/** Text-only excerpt of the conversation, capped so title generation stays cheap. */
export function conversationExcerpt(messages: readonly UIMessage[]): string {
  const lines: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const text = message.parts
      .flatMap((part) => (part.type === 'text' ? [part.text.trim()] : []))
      .filter(Boolean)
      .join('\n')
    if (!text) continue
    lines.push(`${message.role === 'user' ? 'User' : 'Assistant'}: ${text}`)
  }
  const transcript = lines.join('\n\n')
  return transcript.length > TRANSCRIPT_MAX ? transcript.slice(-TRANSCRIPT_MAX) : transcript
}

/** Keep a single clean line: models sometimes wrap titles in quotes or add a label. */
export function normalizeSessionTitle(raw: string): string {
  const firstLine = raw.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
  let title = firstLine.replace(/^(?:会话标题|标题|conversation title|title)\s*[:：-]\s*/i, '')
  title = title.replace(/^[#>*\s]+/, '').replace(/[#*\s]+$/, '')
  title = title.replace(/^["'“”‘’「」『』《》]+|["'“”‘’「」『』《》]+$/g, '')
  title = title.replace(/[。．.!！?？;；:：,，、]+$/u, '')
  title = title.replace(/\s+/g, ' ').trim()
  return [...title].slice(0, SESSION_TITLE_MAX).join('').trim()
}

export async function generateSessionTitle({
  model,
  messages,
  locale,
}: {
  model: LanguageModel
  messages: readonly UIMessage[]
  locale: AgentLocale
}): Promise<string> {
  const transcript = conversationExcerpt(messages)
  if (!transcript) return ''
  const result = await generateText({
    model,
    system: TITLE_SYSTEM[locale],
    prompt: transcript,
    maxOutputTokens: 64,
    temperature: 0.3,
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
  })
  return normalizeSessionTitle(result.text)
}
