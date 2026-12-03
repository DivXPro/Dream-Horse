import { Plus } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'

/** 无胶片时的整页空态；胶片插画仅作装饰，语义由标题与说明承担。 */
export function ProductionEmptyState({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation()
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-14 text-center"
      data-testid="production-no-roll"
    >
      <svg
        viewBox="0 0 320 200"
        className="h-auto w-[280px] max-w-full"
        fill="none"
        aria-hidden="true"
        focusable="false"
        strokeWidth="1.25"
      >
        <circle cx="160" cy="96" r="76" fill="var(--muted)" fillOpacity="0.55" />
        <circle
          cx="160"
          cy="96"
          r="88"
          stroke="var(--border)"
          strokeDasharray="2 7"
          strokeLinecap="round"
        />
        <circle cx="63" cy="49" r="4" fill="var(--primary)" fillOpacity="0.16" />
        <circle cx="264" cy="145" r="5" fill="var(--primary)" fillOpacity="0.12" />
        <path
          d="M253 43v12M247 49h12"
          stroke="var(--muted-foreground)"
          strokeOpacity="0.3"
          strokeLinecap="round"
        />
        <g transform="rotate(-5 160 102)">
          <rect
            x="76"
            y="55"
            width="168"
            height="94"
            rx="12"
            fill="var(--card)"
            stroke="var(--muted-foreground)"
            strokeOpacity="0.3"
          />
          <path
            d="M94 68h132M94 136h132"
            stroke="var(--muted)"
            strokeWidth="7"
            strokeDasharray="9 10"
            strokeLinecap="round"
          />
          <rect x="94" y="82" width="59" height="40" rx="5" fill="var(--muted)" />
          <path
            d="m99 116 14-15 10 9 8-8 16 14"
            stroke="var(--muted-foreground)"
            strokeOpacity="0.35"
            strokeLinejoin="round"
          />
          <rect x="167" y="82" width="59" height="40" rx="5" fill="var(--muted)" />
          <path
            d="m190 92 15 10-15 10Z"
            fill="var(--card)"
            stroke="var(--muted-foreground)"
            strokeOpacity="0.35"
            strokeLinejoin="round"
          />
        </g>
        <ellipse cx="160" cy="177" rx="71" ry="5" fill="var(--muted)" fillOpacity="0.75" />
      </svg>
      <h2 className="mt-2 text-base font-medium tracking-tight text-foreground/90">{t('production.empty.title')}</h2>
      <p className="mt-2 max-w-80 text-sm leading-6 text-muted-foreground">
        {t('production.empty.description')}
      </p>
      <Button className="mt-6" size="sm" variant="accent" onClick={onAdd}>
        <Plus data-icon="inline-start" />
        {t('production.roll.add')}
      </Button>
    </div>
  )
}
