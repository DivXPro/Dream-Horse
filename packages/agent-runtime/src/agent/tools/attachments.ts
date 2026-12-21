import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { decodeUtf8Attachment, hasValidImageSignature } from '../attachments/content.js'
import type { OcrManager } from '../attachments/ocr/manager.js'
import { extractPdfText } from '../attachments/pdf.js'
import type { PdfProgress } from '../attachments/pdf.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import { serialByKey } from '../../serial-by-key.js'
import { apiValue } from './api.js'
import type { AgentApi } from './api.js'

export const DEFAULT_ATTACHMENT_READ_LENGTH = 12000

export type AttachmentReadProgress = {
  offset: number
  totalChars?: number
  failedPages?: number[]
}

export type AttachmentToolContext = {
  sessionId: string
  ocr: OcrManager
  onPdfProgress?: (progress: PdfProgress) => void
  importAttachmentReads?: () => Map<string, AttachmentReadProgress> | undefined
}

/**
 * OCR 失败按错误名映射(而不是 instanceof):agent 工具可能拿到跨 realm 的
 * 错误对象,测试替身也只设置 name;两者都应得到同一套诚实错误码。
 */
function ocrErrorResults(locale: AgentLocale): Record<string, { code: string; message: string }> {
  return {
    OcrEngineUnavailableError: {
      code: 'OCR_ENGINE_UNAVAILABLE',
      message:
        locale !== 'zh-CN'
          ? 'No OCR engine is available on this machine (system OCR unavailable and cannot be downloaded). Try again when online.'
          : '本机没有可用的 OCR 引擎(系统 OCR 不可用且无法下载)。请联网后重试。',
    },
    OcrLanguageMissingError: {
      code: 'OCR_LANGUAGE_MISSING',
      message:
        locale !== 'zh-CN'
          ? 'The OCR engine is missing Chinese/English language data; install the language pack and try again.'
          : 'OCR 引擎缺少中文/英文语言数据,请安装语言包后重试。',
    },
    OcrDownloadError: {
      code: 'OCR_DOWNLOAD_FAILED',
      message:
        locale !== 'zh-CN'
          ? 'OCR component download failed; check your network and try again.'
          : 'OCR 组件下载失败,请检查网络后重试。',
    },
    OcrTimeoutError: {
      code: 'OCR_TIMEOUT',
      message: locale === 'zh-CN'
        ? '处理 PDF 超时。可以拆成几份较短的 PDF 后重试。'
        : 'PDF processing timed out. Try splitting the PDF into shorter files.',
    },
  }
}

function ocrErrorResult(error: unknown, locale: AgentLocale): { code: string; message: string } | undefined {
  return error instanceof Error ? ocrErrorResults(locale)[error.name] : undefined
}

/**
 * Read-only session attachment tools: metadata listing and decoded text reads
 * scoped to the current chat session.
 */
export function attachmentTools(ctx: AttachmentToolContext & {
  agentApi: Pick<AgentApi, 'listAttachments' | 'readAttachmentContent'>
  /** 工具文案语言;缺省 zh-CN(测试直连本工厂时省略)。 */
  locale?: AgentLocale
}): Record<string, Tool> {
  const locale = ctx.locale ?? 'zh-CN'
  const serialRead = serialByKey()
  const descriptions: Record<string, LocalizedText> = {
    list_session_attachments: {
      'zh-CN': '列出当前 Agent 会话的附件元数据',
      en: 'List the metadata of the attachments in the current agent session.',
    },
    read_attachment: {
      'zh-CN': '按解码后的 Unicode 字符区间读取当前会话的文本或 PDF 附件。导入剧本时只需传附件 ID，每次从首个未读字符开始（忽略 offset，每段默认 12000 字），直到 nextOffset 为 null。',
      en: 'Read a text or PDF attachment in this session by Unicode character range. During a script import, pass the attachment ID to read from the first unread character (offset is ignored, chunks default to 12000 characters). Continue until nextOffset is null.',
    },
    read_image_attachment: {
      'zh-CN': '识别当前 Agent 会话中图片附件的文字;仅当模型没有原生读取该图片格式时使用',
      en: 'Recognize text in an image attachment of the current agent session; use when the model cannot natively read its image format.',
    },
  }

  async function readRange(attachmentId: string, offset: number, length: number, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const attachment = apiValue(await ctx.agentApi.readAttachmentContent(ctx.sessionId, attachmentId, signal), locale)
    signal?.throwIfAborted()
    const { data } = attachment
    let decoded = decodeUtf8Attachment(attachment, data)
    let failedPages: number[] | undefined
    if (decoded === null && attachment.mimeType === 'application/pdf') {
      try {
        const extracted = await extractPdfText(data, {
          ocr: ctx.ocr,
          ...(signal ? { signal } : {}),
          ...(ctx.onPdfProgress ? { onProgress: ctx.onPdfProgress } : {}),
        })
        decoded = extracted.text
        failedPages = extracted.failedPages
      } catch (error) {
        signal?.throwIfAborted()
        const ocrFailure = ocrErrorResult(error, locale)
        if (ocrFailure) return ocrFailure
        console.error('[agent-attachments] PDF text extraction failed', { attachmentId, error })
        return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
      }
    }
    if (decoded === null) return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
    const chars = Array.from(decoded)
    const start = Math.min(offset, chars.length)
    const end = Math.min(start + length, chars.length)
    const hasMore = end < chars.length
    return {
      attachmentId,
      content: chars.slice(start, end).join(''),
      range: { start, end },
      returnedChars: end - start,
      totalChars: chars.length,
      nextOffset: hasMore ? end : null,
      hasMore,
      ...(failedPages !== undefined ? { failedPages } : {}),
    }
  }

  return {
    list_session_attachments: tool({
      description: pick(descriptions.list_session_attachments!, locale),
      inputSchema: z.object({}),
      execute: async () => {
        const attachments = apiValue(await ctx.agentApi.listAttachments(ctx.sessionId), locale)
        return {
          attachments: attachments.map(({ id, originalName, mimeType, sizeBytes, createdAt }) =>
            ({ id, originalName, mimeType, sizeBytes, createdAt })),
        }
      },
    }),
    read_attachment: tool({
      description: pick(descriptions.read_attachment!, locale),
      inputSchema: z.object({
        attachmentId: z.string(),
        offset: z.number().int().min(0).default(0),
        length: z.number().int().min(1).max(32000).default(DEFAULT_ATTACHMENT_READ_LENGTH),
      }),
      execute: async ({ attachmentId, offset = 0, length = DEFAULT_ATTACHMENT_READ_LENGTH }, { abortSignal }) => {
        const reads = ctx.importAttachmentReads?.()
        if (!reads) return readRange(attachmentId, offset, length, abortSignal)
        const progress = reads.get(attachmentId) ?? { offset: 0 }
        reads.set(attachmentId, progress)
        return serialRead(attachmentId, async () => {
          const result = await readRange(attachmentId, progress.offset, Math.max(length, DEFAULT_ATTACHMENT_READ_LENGTH), abortSignal)
          if ('range' in result && result.range) {
            progress.failedPages = result.failedPages ?? []
            if (progress.failedPages.length > 0) {
              const message = pick({
                'zh-CN': `PDF 第 ${progress.failedPages.join('、')} 页未能识别。`,
                en: `Could not recognize PDF pages ${progress.failedPages.join(', ')}.`,
              }, locale)
              return { code: 'ATTACHMENT_OCR_INCOMPLETE', attachmentId, failedPages: progress.failedPages, error: message }
            }
            progress.offset = result.range.end
            progress.totalChars = result.totalChars
          }
          return result
        })
      },
    }),
    read_image_attachment: tool({
      description: pick(descriptions.read_image_attachment!, locale),
      inputSchema: z.object({
        attachmentId: z.string(),
      }),
      execute: async ({ attachmentId }) => {
        const { mimeType, data } = apiValue(await ctx.agentApi.readAttachmentContent(ctx.sessionId, attachmentId), locale)
        if (!mimeType.startsWith('image/') || !hasValidImageSignature(data)) {
          return { code: 'ATTACHMENT_IMAGE_UNSUPPORTED', attachmentId }
        }
        try {
          const result = await ctx.ocr.recognize([{ pageNumber: 1, png: data }])
          return {
            attachmentId,
            content: result.texts.get(1) ?? '',
            recognized: result.texts.has(1),
          }
        } catch (error) {
          const ocrFailure = ocrErrorResult(error, locale)
          if (ocrFailure) return { ...ocrFailure, attachmentId }
          throw error
        }
      },
    }),
  }
}
