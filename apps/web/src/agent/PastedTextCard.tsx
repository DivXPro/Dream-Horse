import { CaretRight, Textbox, X } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import type { PastedTextData } from './pasted-text.js'

export function PastedTextCard({ data, onShow, onRemove }: {
  data: PastedTextData
  onShow?: (() => void) | undefined
  onRemove?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  return (
    <div className="group/pasted relative flex h-16 w-full min-w-0 max-w-[300px] items-center gap-3 rounded-2xl border border-border/70 bg-muted/25 px-3 py-2">
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <Textbox className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span title={data.name} className="block truncate text-[13px] font-medium leading-[18px] text-foreground">
          {data.name}
        </span>
        <button
          type="button"
          disabled={!onShow}
          onClick={onShow}
          className="mt-0.5 flex max-w-full items-center gap-1 text-left text-[11px] leading-[15px] text-muted-foreground underline decoration-muted-foreground/60 underline-offset-2 enabled:hover:text-foreground disabled:cursor-default disabled:no-underline"
        >
          <span className="truncate">{t('agent.pastedText.showInComposer')}</span>
          {onShow && <CaretRight className="size-3 shrink-0" />}
        </button>
      </span>
      {onRemove && (
        <button
          type="button"
          aria-label={t('agent.attachment.remove', { name: data.name })}
          onClick={onRemove}
          className="pointer-events-none absolute right-[5px] top-[5px] z-10 flex size-6 -translate-y-1/2 translate-x-1/2 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground opacity-0 shadow-sm transition-[opacity,background-color,color] duration-150 hover:bg-muted hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 group-hover/pasted:pointer-events-auto group-hover/pasted:opacity-100 group-focus-within/pasted:pointer-events-auto group-focus-within/pasted:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}
