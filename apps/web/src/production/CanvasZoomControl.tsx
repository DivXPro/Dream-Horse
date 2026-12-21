import { CaretDown, MapTrifold, Minus, Plus } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'

type CanvasZoomControlProps = {
  zoom: number
  onFit: () => void
  onZoom: (zoom: number) => void
  appearance?: 'panel' | 'canvas'
  minZoom?: number
  maxZoom?: number
  fitActive?: boolean
  testIdPrefix?: string
  className?: string
}

export function CanvasZoomControl({
  zoom,
  onFit,
  onZoom,
  appearance = 'canvas',
  minZoom = 0.05,
  maxZoom = 4,
  fitActive = false,
  testIdPrefix = 'canvas',
  className,
}: CanvasZoomControlProps) {
  const { t } = useTranslation()
  const minPercent = Math.ceil(minZoom * 100)
  const maxPercent = Math.floor(maxZoom * 100)
  const percent = Math.max(minPercent, Math.min(maxPercent, Math.round(zoom * 100)))
  const zoomLabel = `${percent}%`
  const step = percent < 25 ? 5 : percent < 100 ? 10 : 25
  const presets = [50, 100, 200].filter(
    (preset) => preset >= minPercent && preset <= maxPercent,
  )
  const testId = (suffix: string) => `${testIdPrefix}-${suffix}`
  const appearanceClass = appearance === 'panel'
    ? 'border-border/70 bg-background/95 text-foreground shadow-lg'
    : 'border-border/60 bg-background/70 text-popover-foreground shadow-[0_8px_24px_-12px_rgba(0,0,0,0.75)] backdrop-blur-2xl'
  const iconButtonClass =
    'size-7 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground'

  return (
    <div
      role="group"
      aria-label={t('production.editor.zoomControls')}
      data-testid={testId('zoom-controls')}
      className={cn(
        'flex h-8 items-center rounded-full border p-0.5',
        appearanceClass,
        className,
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={iconButtonClass}
        data-testid={testId('zoom-out')}
        aria-label={t('production.editor.zoomOut')}
        title={t('production.editor.zoomOut')}
        disabled={percent <= minPercent}
        onClick={() => onZoom((percent - step) / 100)}
      >
        <Minus className="size-3.5" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 min-w-12 rounded-full px-1.5 text-[11px] font-medium tabular-nums text-foreground/80 hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
              data-testid={testId('zoom')}
              aria-label={`${t('production.editor.zoomControls')} · ${zoomLabel}`}
              title={`${t('production.editor.zoomControls')} · ${zoomLabel}`}
            />
          }
        >
          <span>{zoomLabel}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="w-44">
          <DropdownMenuItem onClick={onFit}>
            <MapTrifold data-icon="inline-start" />
            {t('production.editor.zoomToFit')}
            <DropdownMenuShortcut>⇧1</DropdownMenuShortcut>
          </DropdownMenuItem>
          {presets.map((preset) => (
            <DropdownMenuItem key={preset} onClick={() => onZoom(preset / 100)}>
              <span
                aria-hidden="true"
                className="w-4 text-center text-[11px] tabular-nums text-muted-foreground"
              >
                %
              </span>
              {t('production.editor.zoomToPercent', { percent: preset })}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={iconButtonClass}
        data-testid={testId('zoom-in')}
        aria-label={t('production.editor.zoomIn')}
        title={t('production.editor.zoomIn')}
        disabled={percent >= maxPercent}
        onClick={() => onZoom((percent + step) / 100)}
      >
        <Plus className="size-3.5" />
      </Button>
      <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn(iconButtonClass, 'aria-pressed:bg-muted aria-pressed:text-foreground')}
        data-testid={testId('zoom-fit')}
        aria-label={t('production.editor.zoomToFit')}
        aria-keyshortcuts="Shift+1"
        aria-pressed={fitActive}
        title={`${t('production.editor.zoomToFit')} (⇧1)`}
        onClick={onFit}
      >
        <MapTrifold className="size-4" />
      </Button>
    </div>
  )
}
