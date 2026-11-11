import { useTranslation } from '../i18n/index.js'

/** 场地卡片空态：轻量场景插画，使用主题变量以适配明暗色。 */
export function LocationImagePlaceholder() {
  const { t } = useTranslation()
  return (
    <>
      <svg
        role="img"
        aria-label={t('entity.locationPlaceholder.aria')}
        viewBox="0 0 320 320"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
      >
        <rect width="320" height="320" fill="var(--muted)" opacity="0.32" />
        <circle cx="238" cy="72" r="28" fill="var(--primary)" opacity="0.13" />
        <g fill="none" stroke="var(--muted-foreground)" strokeWidth="1.5" opacity="0.18">
          <path d="M48 78h45c10 0 10-14 0-14-2-10-20-12-25-2-12-5-23 3-20 16Z" />
          <path d="M218 112h38c9 0 9-12 0-12-2-8-16-10-20-2-10-4-19 3-18 14Z" />
        </g>
        <path
          d="M-16 224 66 132l48 54 64-86 156 124Z"
          fill="var(--muted-foreground)"
          opacity="0.08"
        />
        <path
          d="M-20 244 82 154l48 50 62-58 148 104Z"
          fill="var(--muted-foreground)"
          opacity="0.12"
        />
        <path
          d="m151 134 27-34 31 38"
          fill="none"
          stroke="var(--muted-foreground)"
          strokeWidth="1.5"
          opacity="0.2"
        />
        <path
          d="M0 238c70-20 118 18 177-2s101-18 143-4v88H0Z"
          fill="var(--card)"
          opacity="0.94"
        />
        <path
          d="M138 330c-2-42 55-49 43-88"
          fill="none"
          stroke="var(--primary)"
          strokeWidth="24"
          opacity="0.1"
        />
        <g fill="var(--muted-foreground)" opacity="0.18">
          <path d="m64 238 10-22 10 22h-6v15h-8v-15Z" />
          <path d="m246 236 9-20 9 20h-5v14h-8v-14Z" />
        </g>
      </svg>
      <span className="absolute inset-x-0 bottom-4 mx-auto w-fit rounded-full border border-border/50 bg-background/80 px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-sm">
        {t('entity.locationPlaceholder.upload')}
      </span>
    </>
  )
}
