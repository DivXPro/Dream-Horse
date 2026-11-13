import type { ReactNode } from 'react'
import { Plus } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type EntityEmptyKind = 'character' | 'location' | 'prop'

function CharacterIllustration() {
  return (
    <>
      <rect
        x="68"
        y="58"
        width="68"
        height="92"
        rx="13"
        fill="var(--card)"
        stroke="var(--border)"
        transform="rotate(-9 102 104)"
      />
      <circle cx="101" cy="91" r="13" fill="var(--muted)" />
      <path d="M82 128c2-15 10-23 19-23s17 8 19 23" fill="var(--muted)" />
      <rect
        x="184"
        y="58"
        width="68"
        height="92"
        rx="13"
        fill="var(--card)"
        stroke="var(--border)"
        transform="rotate(9 218 104)"
      />
      <circle cx="219" cy="91" r="13" fill="var(--muted)" />
      <path d="M200 128c2-15 10-23 19-23s17 8 19 23" fill="var(--muted)" />
      <rect
        x="109"
        y="35"
        width="102"
        height="128"
        rx="17"
        fill="var(--card)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.28"
      />
      <circle cx="160" cy="80" r="22" fill="var(--muted)" />
      <circle
        cx="160"
        cy="80"
        r="22"
        fill="none"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.2"
      />
      <path
        d="M125 137c3-25 17-37 35-37s32 12 35 37"
        fill="var(--muted)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.2"
        strokeLinejoin="round"
      />
      <path d="M160 103v33" stroke="var(--card)" strokeOpacity="0.9" />
    </>
  )
}

function LocationIllustration() {
  return (
    <>
      <path
        d="M58 144c22-16 43-18 63-7 24 13 45 13 66 0 22-14 46-13 75 6"
        fill="none"
        stroke="var(--border)"
        strokeLinecap="round"
        strokeDasharray="3 6"
      />
      <rect
        x="83"
        y="38"
        width="154"
        height="120"
        rx="17"
        fill="var(--card)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.28"
      />
      <path d="M99 130l38-43 27 29 20-22 37 36" fill="var(--muted)" strokeLinejoin="round" />
      <path
        d="M99 130l38-43 27 29 20-22 37 36"
        fill="none"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.32"
        strokeLinejoin="round"
      />
      <circle cx="190" cy="72" r="13" fill="var(--primary)" fillOpacity="0.09" />
      <circle
        cx="190"
        cy="72"
        r="13"
        fill="none"
        stroke="var(--primary)"
        strokeOpacity="0.28"
      />
      <path
        d="M229 116c0-11 9-20 20-20s20 9 20 20c0 15-20 34-20 34s-20-19-20-34Z"
        fill="var(--card)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.45"
        strokeLinejoin="round"
      />
      <circle cx="249" cy="116" r="6" fill="var(--muted)" />
      <path
        d="M65 74v24M53 86h24"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.35"
        strokeLinecap="round"
      />
    </>
  )
}

function PropIllustration() {
  return (
    <>
      <path
        d="M160 39v16M130 49l9 13M190 49l-9 13"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.38"
        strokeLinecap="round"
      />
      <path
        d="m160 62 4.7 9.5 10.5 1.5-7.6 7.4 1.8 10.4-9.4-4.9-9.4 4.9 1.8-10.4-7.6-7.4 10.5-1.5Z"
        fill="var(--primary)"
        fillOpacity="0.09"
        stroke="var(--primary)"
        strokeOpacity="0.34"
        strokeLinejoin="round"
      />
      <path
        d="m101 96 59-17 59 17-59 22Z"
        fill="var(--card)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.32"
        strokeLinejoin="round"
      />
      <path
        d="m101 96-22-18 57-17 24 18M219 96l22-18-57-17-24 18"
        fill="var(--muted)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.28"
        strokeLinejoin="round"
      />
      <path
        d="m101 96 9 54 50 17 50-17 9-54-59 22Z"
        fill="var(--card)"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.32"
        strokeLinejoin="round"
      />
      <path
        d="m110 150 50-18 50 18-50 17Z"
        fill="var(--muted)"
        fillOpacity="0.65"
      />
      <path d="M160 118v49" stroke="var(--muted-foreground)" strokeOpacity="0.24" />
      <circle cx="75" cy="127" r="5" fill="var(--muted)" />
      <circle cx="246" cy="67" r="4" fill="var(--muted)" />
    </>
  )
}

function EmptyIllustration({ kind }: { kind: EntityEmptyKind }) {
  const illustrations: Record<EntityEmptyKind, ReactNode> = {
    character: <CharacterIllustration />,
    location: <LocationIllustration />,
    prop: <PropIllustration />,
  }

  return (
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
      {illustrations[kind]}
      <ellipse cx="160" cy="177" rx="71" ry="5" fill="var(--muted)" fillOpacity="0.75" />
    </svg>
  )
}

/** 人物、场地、道具共用的整页空状态；插画仅作装饰，语义由标题和说明承担。 */
export function EntityEmptyState({
  kind,
  title,
  description,
  actionLabel,
  onAction,
  className,
}: {
  kind: EntityEmptyKind
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex min-h-full flex-col items-center justify-center px-6 py-14 text-center',
        className,
      )}
    >
      <EmptyIllustration kind={kind} />
      <h2 className="mt-2 text-base font-medium tracking-tight text-foreground/90">{title}</h2>
      <p className="mt-2 max-w-80 text-sm leading-6 text-muted-foreground">{description}</p>
      {actionLabel !== undefined && onAction !== undefined && (
        <Button className="mt-6" size="sm" onClick={onAction}>
          <Plus data-icon="inline-start" />
          {actionLabel}
        </Button>
      )}
    </div>
  )
}
