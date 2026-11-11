import type { CSSProperties } from 'react'
import { useTranslation } from '@/i18n/index.js'

/** Matrix dot loader (transitions.dev P33, centre-pulse variant):
 *  a 4×4 grid of 2px dots sharing one 1200ms colour pulse; the inner four
 *  dots lead and the outer ring follows 192ms later. Delays are static per
 *  index — no JS loop needed at this size. */
const INNER = [5, 6, 9, 10]

export function ThinkingDots() {
  const { t } = useTranslation()
  return (
    <div role="status" aria-label={t('agent.thinking.label')} className="grid h-[14px] w-[14px] grid-cols-4 gap-[2px]">
      {Array.from({ length: 16 }, (_, i) => (
        <span
          key={i}
          className="pi-thinking-dot size-[2px] rounded-[0.5px]"
          style={{ '--d': INNER.includes(i) ? 0 : 192 } as CSSProperties}
        />
      ))}
      <span className="sr-only">{t('agent.thinking.sr')}</span>
    </div>
  )
}
