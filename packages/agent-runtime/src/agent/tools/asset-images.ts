import { imageSize } from 'image-size'
import { tool, type Tool, type UserModelMessage } from 'ai'
import { z } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import { DEFAULT_AGENT_ATTACHMENT_LIMITS } from '../attachments/config.js'
import type { AgentApi } from './api.js'

const DEFAULT_MAX_IMAGES = 10

const ERRORS = {
  ASSET_IMAGE_UNAVAILABLE: {
    'zh-CN': '无法读取该资产。先用 list_assets 确认资产 ID 属于当前剧目。',
    en: 'Could not read this asset. Confirm its ID belongs to the current drama with list_assets.',
  },
  ASSET_IMAGE_UNSUPPORTED: {
    'zh-CN': '该资产不是图片，或格式不在当前模型的图片输入能力内。',
    en: 'The asset is not an image, or its format is not accepted by the current model.',
  },
  ASSET_IMAGE_INVALID: {
    'zh-CN': '该资产的内容不是有效图片。',
    en: 'The asset does not contain a valid image.',
  },
  ASSET_IMAGE_TOO_LARGE: {
    'zh-CN': '该图片超过本批次可读取的大小上限。',
    en: 'The image exceeds the size limit for this batch.',
  },
  ASSET_IMAGE_LIMIT_REACHED: {
    'zh-CN': '本批次图片数量已达上限，请在下一步继续读取。',
    en: 'This batch has reached its image limit. Continue reading in the next step.',
  },
} satisfies Record<string, LocalizedText>

type AssetImageError = keyof typeof ERRORS
type AssetImageInput = { assetId: string }

function failure(code: AssetImageError, locale: AgentLocale) {
  return { error: { code, message: pick(ERRORS[code], locale) } }
}

export function createAssetImageTurn(
  agentApi: Pick<AgentApi, 'readAssetContent'>,
  locale: AgentLocale,
  options: {
    supportedMediaTypes: string[]
    maxBytes?: number | undefined
    maxImages?: number | undefined
  },
): {
  tool: Tool<AssetImageInput>
  readonly hasImages: boolean
  modelMessage(): UserModelMessage | undefined
  clear(): void
} {
  const supported = new Set(options.supportedMediaTypes.filter((type) => type.startsWith('image/')))
  const imageParts: Exclude<UserModelMessage['content'], string> = []
  let remainingImages = options.maxImages ?? DEFAULT_MAX_IMAGES
  let remainingBytes = options.maxBytes ?? DEFAULT_AGENT_ATTACHMENT_LIMITS.maxBytes
  const read = tool({
    description: pick({
      'zh-CN': '按资产 ID 读取当前剧目的图片原图并查看。先用 list_assets 找到资产 ID；需要对照多张图片时依次调用。',
      en: 'Read and view the original image asset in the current drama by asset ID. Find IDs with list_assets, then call this tool once per image.',
    }, locale),
    inputSchema: z.object({ assetId: z.string().min(1).max(200) }).strict(),
    metadata: { impact: 'read', resource: 'asset' },
    async execute({ assetId }, { abortSignal }) {
      abortSignal?.throwIfAborted()
      if (remainingImages <= 0) return failure('ASSET_IMAGE_LIMIT_REACHED', locale)
      if (remainingBytes <= 0) return failure('ASSET_IMAGE_TOO_LARGE', locale)
      const result = await agentApi.readAssetContent(assetId, abortSignal)
      if (!result.ok) {
        if (result.status === 413) return failure('ASSET_IMAGE_TOO_LARGE', locale)
        if (result.status === 415) return failure('ASSET_IMAGE_UNSUPPORTED', locale)
        return failure('ASSET_IMAGE_UNAVAILABLE', locale)
      }
      abortSignal?.throwIfAborted()
      if (remainingImages <= 0) return failure('ASSET_IMAGE_LIMIT_REACHED', locale)
      const { mimeType, data } = result.value
      if (!supported.has(mimeType)) {
        return failure('ASSET_IMAGE_UNSUPPORTED', locale)
      }
      if (data.byteLength > remainingBytes) return failure('ASSET_IMAGE_TOO_LARGE', locale)
      let dimensions: ReturnType<typeof imageSize>
      try {
        dimensions = imageSize(data)
      } catch {
        return failure('ASSET_IMAGE_INVALID', locale)
      }
      const { width, height } = dimensions
      const bytes = new Uint8Array(data)
      imageParts.push(
        { type: 'text', text: `Drama asset — ${assetId}, ${mimeType}, ${width}×${height}, ${data.byteLength} bytes` },
        { type: 'file', mediaType: mimeType, data: bytes },
      )
      remainingImages -= 1
      remainingBytes -= data.byteLength
      return { assetId, mimeType, width, height, bytes: data.byteLength }
    },
  })
  return {
    tool: read,
    get hasImages() { return imageParts.length > 0 },
    modelMessage(): UserModelMessage | undefined {
      if (imageParts.length === 0) return undefined
      return { role: 'user', content: [...imageParts] }
    },
    clear() {
      imageParts.length = 0
      remainingImages = options.maxImages ?? DEFAULT_MAX_IMAGES
      remainingBytes = options.maxBytes ?? DEFAULT_AGENT_ATTACHMENT_LIMITS.maxBytes
    },
  }
}
