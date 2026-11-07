import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { decodeUtf8Attachment } from '../attachments/content.js'
import type { OcrManager } from '../attachments/ocr/manager.js'
import { extractPdfText } from '../attachments/pdf.js'
import type { AgentAttachmentService } from '../attachments/service.js'
import type { AgentAttachment, AttachmentScope } from '../attachments/types.js'

/**
 * OCR 失败按错误名映射(而不是 instanceof):agent 工具可能拿到跨 realm 的
 * 错误对象,测试替身也只设置 name;两者都应得到同一套诚实错误码。
 */
const OCR_ERROR_RESULTS: Record<string, { code: string; message: string }> = {
  OcrEngineUnavailableError: {
    code: 'OCR_ENGINE_UNAVAILABLE',
    message: '本机没有可用的 OCR 引擎(系统 OCR 不可用且无法下载)。请联网后重试。',
  },
  OcrLanguageMissingError: {
    code: 'OCR_LANGUAGE_MISSING',
    message: 'OCR 引擎缺少中文/英文语言数据,请安装语言包后重试。',
  },
  OcrDownloadError: {
    code: 'OCR_DOWNLOAD_FAILED',
    message: 'OCR 组件下载失败,请检查网络后重试。',
  },
}

function ocrErrorResult(error: unknown): { code: string; message: string } | undefined {
  return error instanceof Error ? OCR_ERROR_RESULTS[error.name] : undefined
}

/** Metadata DTO only — storageKey stays server-internal, never exposed to the model. */
function toToolDto(attachment: AgentAttachment) {
  const { id, originalName, mimeType, sizeBytes, createdAt } = attachment
  return { id, originalName, mimeType, sizeBytes, createdAt }
}

/**
 * Read-only session attachment tools: metadata listing and decoded text reads
 * scoped to the current chat session. All access goes through the attachment
 * service (ownership enforced there); nothing writes DB or objects.
 */
export function attachmentTools(ctx: {
  service: AgentAttachmentService
  scope: AttachmentScope
  ocr: OcrManager
}): Record<string, Tool> {
  return {
    list_session_attachments: tool({
      description: '列出当前 Agent 会话的附件元数据',
      inputSchema: z.object({}),
      execute: async () => ({ attachments: (await ctx.service.list(ctx.scope)).map(toToolDto) }),
    }),
    read_attachment: tool({
      description: '按解码后 Unicode 字符范围读取当前会话的文本或 PDF 附件;其他二进制附件不可读取',
      inputSchema: z.object({
        attachmentId: z.string(),
        offset: z.number().int().min(0).default(0),
        length: z.number().int().min(1).max(32000).default(12000),
      }),
      execute: async ({ attachmentId, offset, length }) => {
        const { attachment, data } = await ctx.service.read(ctx.scope, attachmentId)
        let decoded = decodeUtf8Attachment(attachment, data)
        let failedPages: number[] | undefined
        if (decoded === null && attachment.mimeType === 'application/pdf') {
          try {
            const extracted = await extractPdfText(data, { ocr: ctx.ocr })
            decoded = extracted.text
            failedPages = extracted.failedPages
          } catch (error) {
            const ocrFailure = ocrErrorResult(error)
            if (ocrFailure) return ocrFailure
            console.error('[agent-attachments] PDF text extraction failed', { attachmentId, error })
            return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
          }
        }
        if (decoded === null) return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
        const chars = Array.from(decoded)
        return {
          attachmentId,
          content: chars.slice(offset, offset + length).join(''),
          totalChars: chars.length,
          hasMore: offset + length < chars.length,
          ...(failedPages !== undefined ? { failedPages } : {}),
        }
      },
    }),
  }
}
