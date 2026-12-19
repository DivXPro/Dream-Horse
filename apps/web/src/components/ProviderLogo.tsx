import { PlugsConnected } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'

const providerLogos = new Map([
  ['deepseek', 'deepseek'],
  ['openai', 'openai'],
  ['anthropic', 'anthropic'],
  ['kimi', 'kimi'],
  ['opencode-go', 'opencode'],
  ['magpie', 'magpie'],
  ['seedream', 'volcengine'],
  ['seedance', 'volcengine'],
  ['volcengine', 'volcengine'],
  ['imagen', 'gemini'],
  ['veo', 'gemini'],
  ['google', 'google'],
  ['kling', 'kling'],
  ['kling-video', 'kling'],
  ['minimax', 'minimax'],
  ['minimax-video', 'minimax'],
  ['happywan', 'wan'],
  ['alibaba', 'wan'],
  ['pixverse', 'pixverse'],
  ['runway', 'runway'],
  ['higgsfield', 'higgsfield'],
])

export function ProviderLogo({ id, className }: { id?: string | undefined; className?: string }) {
  const logo = id ? providerLogos.get(id) : undefined
  const src = logo && `/provider-icons/${logo}.svg`
  const size = cn('size-4 shrink-0', className)
  return src ? (
    <img
      src={src}
      alt=""
      draggable={false}
      className={cn(size, 'object-contain [color-scheme:light] dark:[color-scheme:dark]')}
    />
  ) : <PlugsConnected aria-hidden="true" className={size} />
}
