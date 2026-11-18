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
    <div className="flex h-14 w-full min-w-0 max-w-[300px] items-center gap-2.5 rounded-xl border border-border/70 bg-muted/25 px-2 py-1.5">
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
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
          className="-me-1 flex size-6 shrink-0 items-center justify-center self-start rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}
