import { ChatCircle, Image, VideoCamera } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import type { ProviderModuleKey } from './api.js'

const modelLogos: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:seedance|seedream)\b/i, 'bytedance'],
  [/\bclaude\b/i, 'claude'],
  [/\b(?:nano[- ]banana|gemini-[\w.-]+-image)\b/i, 'nanobanana'],
  [/\bgemini\b/i, 'gemini'],
  [/\b(?:gpt|dall-e|o[134])\b/i, 'openai'],
  [/\bdeepseek\b/i, 'deepseek'],
  [/\bkling\b/i, 'kling'],
  [/\b(?:happywan|happy-wan|wan)\b/i, 'wan'],
  [/\bpixverse\b/i, 'pixverse'],
  [/\b(?:runway|gen-?4(?:\.5)?)\b/i, 'runway'],
  [/\b(?:minimax|image-01)\b/i, 'minimax'],
  [/\b(?:kimi|k[23])\b/i, 'kimi'],
]

const fallbackIcons = {
  agentLlm: ChatCircle,
  imageGen: Image,
  videoGen: VideoCamera,
}

export function ModelLogo({ model, label, moduleKey, className }: {
  model: string
  label?: string
  moduleKey: ProviderModuleKey
  className?: string
}) {
  const match = modelLogos.find(([pattern]) => pattern.test(model))
    ?? modelLogos.find(([pattern]) => label && pattern.test(label))
  const logo = match?.[1]
  const size = cn('size-4 shrink-0', className)
  const Fallback = fallbackIcons[moduleKey]

  return logo ? (
    <img src={`/provider-icons/${logo}.svg`} alt="" draggable={false}
      className={cn(size, 'object-contain [color-scheme:light] dark:[color-scheme:dark]')} />
  ) : <Fallback aria-hidden="true" className={size} />
}
