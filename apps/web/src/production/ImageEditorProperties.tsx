import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  AlignBottomSimple, AlignCenterHorizontalSimple, AlignCenterVerticalSimple, AlignLeftSimple,
  AlignRightSimple, AlignTopSimple, ArrowClockwise, ArrowCounterClockwise, ArrowsCounterClockwise,
  CaretDown, Checkerboard, Crop, DownloadSimple, Eraser as EraserIcon, FlipHorizontal, FlipVertical,
  Hash, ImageSquare, LockKey, LockKeyOpen, Magnet, PaintBrush, PaintBrushBroad, Selection, SelectionAll,
  Shapes, SlidersHorizontal, Swatches, TextB, TextItalic, TextT, Trash as Trash2,
} from '@phosphor-icons/react'
import type { ProductionImageEditorDocument, ProductionImageEditorLayer } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import { EDITOR_MIN_SIZE, IMAGE_EDITOR_MAX_SIZE, resizeEditorDimensions, type EditorBounds } from './image-editor.js'
import { RatioGlyph } from './ShootSettingsControls.js'

type LayerPatch =
  | Partial<Extract<ProductionImageEditorLayer, { type: 'image' }>>
  | Partial<Extract<ProductionImageEditorLayer, { type: 'text' }>>
  | Partial<Extract<ProductionImageEditorLayer, { type: 'shape' }>>
  | Partial<Extract<ProductionImageEditorLayer, { type: 'vector' }>>
  | Partial<Extract<ProductionImageEditorLayer, { type: 'brush' }>>
export type EditorAlignment = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'center'
export type EditorImageTool = 'erase' | 'removePixels'

const layerAlignmentGroups = [
  [['top', AlignTopSimple], ['centerY', AlignCenterVerticalSimple], ['bottom', AlignBottomSimple]],
  [['center', SelectionAll]],
  [['left', AlignLeftSimple], ['centerX', AlignCenterHorizontalSimple], ['right', AlignRightSimple]],
] as const

const ratios = ['1:1', '4:3', '3:2', '16:9', '21:9', '3:4', '2:3', '9:16']
const blendModes = [
  'source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference',
  'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'lighter',
] as const
const fonts = ['Geist Variable', 'Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana']
const CHECKERBOARD_BACKGROUND =
  'conic-gradient(#a3a3a3 25%, #525252 0 50%, #a3a3a3 0 75%, #525252 0) 0 0 / 8px 8px'
const PROPERTY_CONTROL_CLASS =
  'h-7 rounded-lg border border-transparent bg-transparent px-2 text-xs text-foreground transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] aria-expanded:bg-foreground/[0.135] dark:hover:bg-foreground/[0.135] dark:aria-expanded:bg-foreground/[0.135]'
const AXIS_LABEL_CLASS = 'w-4 text-center'

type HsvColor = { h: number; s: number; v: number }

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value))

function normalizeHex(value: string): string | null {
  const raw = value.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw.split('').map((part) => `${part}${part}`).join('')}`.toLowerCase()
  }
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw.toLowerCase()}` : null
}

function hexToHsv(value: string): HsvColor {
  const hex = normalizeHex(value) ?? '#ffffff'
  const red = Number.parseInt(hex.slice(1, 3), 16) / 255
  const green = Number.parseInt(hex.slice(3, 5), 16) / 255
  const blue = Number.parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  let hue = 0
  if (delta > 0) {
    if (max === red) hue = 60 * (((green - blue) / delta) % 6)
    else if (max === green) hue = 60 * ((blue - red) / delta + 2)
    else hue = 60 * ((red - green) / delta + 4)
  }
  return {
    h: (hue + 360) % 360,
    s: max === 0 ? 0 : delta / max,
    v: max,
  }
}

function hsvToHex({ h, s, v }: HsvColor): string {
  const chroma = v * s
  const sector = (h % 360) / 60
  const secondary = chroma * (1 - Math.abs((sector % 2) - 1))
  const offset = v - chroma
  const [red, green, blue] =
    sector < 1 ? [chroma, secondary, 0]
      : sector < 2 ? [secondary, chroma, 0]
        : sector < 3 ? [0, chroma, secondary]
          : sector < 4 ? [0, secondary, chroma]
            : sector < 5 ? [secondary, 0, chroma]
              : [chroma, 0, secondary]
  const channel = (value: number) =>
    Math.round((value + offset) * 255).toString(16).padStart(2, '0')
  return `#${channel(red)}${channel(green)}${channel(blue)}`
}

function NumericField({
  label,
  name = label,
  value,
  min,
  max,
  step = 1,
  suffix,
  compact = false,
  showLabel = true,
  labelClassName,
  onChange,
}: {
  label: string
  name?: string
  value: number
  min: number
  max: number
  step?: number
  suffix?: string
  compact?: boolean
  showLabel?: boolean
  labelClassName?: string
  onChange(value: number): void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const precision = step < 1 ? 2 : 0
  const displayValue = Number(value.toFixed(precision))
  const progress = Math.max(0, Math.min(100, (value - min) / Math.max(step, max - min) * 100))
  return (
    <div
      className={cn(
        'group/number relative flex h-7 min-w-0 items-center overflow-hidden rounded-lg border border-transparent px-1.5 text-xs transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] focus-within:bg-foreground/[0.135]',
        compact && 'bg-transparent',
      )}
    >
      <span className={cn(
        'pointer-events-none absolute inset-y-0 left-0 bg-foreground/[0.075] transition-opacity duration-150 ease-out',
        compact && 'opacity-0 group-hover/number:opacity-100 group-focus-within/number:opacity-100',
      )} style={{ width: `${progress}%` }} />
      {showLabel && (
        <span
          className={cn(
            'pointer-events-none relative shrink-0 truncate text-[10px] font-medium text-muted-foreground',
            labelClassName ?? 'w-[4.75rem]',
          )}
          title={name}
        >
          {label}
        </span>
      )}
      <input
        aria-label={name}
        title={name}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.max(min, Math.min(max, value))}
        disabled={max <= min}
        className="absolute inset-0 m-0 size-full cursor-ew-resize opacity-0"
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
      <input
        aria-label={name}
        type="text"
        inputMode="decimal"
        value={draft ?? displayValue}
        className={cn(
          'relative h-full min-w-0 flex-1 bg-transparent pr-0.5 text-right tabular-nums outline-none',
          showLabel ? 'pl-1' : 'pl-2',
        )}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          if (draft !== null && draft.trim() !== '') {
            const number = Number(draft.replace(',', '.'))
            if (Number.isFinite(number)) onChange(Math.max(min, Math.min(max, number)))
          }
          setDraft(null)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            event.preventDefault()
            setDraft(null)
          }
        }}
      />
      {suffix && <span aria-hidden="true" className="relative shrink-0 pl-1 text-[10px] text-muted-foreground">{suffix}</span>}
    </div>
  )
}

function OptionSelect<T extends string>({
  name,
  value,
  options,
  onChange,
  className,
  menuClassName,
}: {
  name: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange(value: T): void
  className?: string
  menuClassName?: string
}) {
  const selected = options.find((option) => option.value === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={name}
            className={cn(
              PROPERTY_CONTROL_CLASS,
              'group/control min-w-0 flex-1 justify-between px-2.5 text-xs font-normal text-foreground',
              className,
            )}
          />
        }
      >
        <span className="truncate">{selected?.label ?? value}</span>
        <CaretDown className="size-3.5 shrink-0 opacity-60 transition-[color,opacity] duration-150 group-hover/control:text-foreground group-hover/control:opacity-100" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={6} className={cn('min-w-40', menuClassName)}>
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value} closeOnClick className="gap-2 text-xs">
              <span className="truncate">{option.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RatioSelect({ value, onChange, name }: { value: number; onChange(ratio: number): void; name: string }) {
  const { t } = useTranslation()
  const ratioValue = (label: string) => {
    const [width = 1, height = 1] = label.split(':').map(Number)
    return width / height
  }
  const current = ratios.find((ratio) => Math.abs(ratioValue(ratio) - value) < 0.002) ?? ''
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={name}
            className={`${PROPERTY_CONTROL_CLASS} group/control min-w-0 flex-1 justify-between px-2.5 text-xs text-foreground`}
          />
        }
      >
        <span className="truncate">{current || t('production.editor.custom')}</span>
        <CaretDown className="size-3.5 shrink-0 opacity-60 transition-[color,opacity] duration-150 group-hover/control:text-foreground group-hover/control:opacity-100" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={6} className="min-w-48">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(ratio) => onChange(ratioValue(ratio))}
        >
          {ratios.map((ratio) => (
            <DropdownMenuRadioItem
              key={ratio}
              value={ratio}
              closeOnClick
              className="gap-2 text-xs"
            >
              <RatioGlyph ratio={ratio} />
              <span className="font-medium tabular-nums">{ratio}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Section({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section className="overflow-hidden rounded-xl border border-border/70 bg-background/95 shadow-sm">
      <button
        type="button"
        aria-expanded={open}
        className="group/section flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs font-semibold text-foreground/85 transition-[background-color,color] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.045] hover:text-foreground"
        onClick={() => setOpen((current) => !current)}
      >
        {icon && <span className="shrink-0 text-muted-foreground transition-colors duration-150 group-hover/section:text-foreground [&_svg]:size-3.5">{icon}</span>}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <CaretDown className={cn(
          'size-3 shrink-0 text-muted-foreground transition-[color,transform] duration-150 group-hover/section:text-foreground',
          open ? 'rotate-180' : 'rotate-0',
        )} />
      </button>
      {open && <div className="space-y-1.5 px-1.5 pb-2">{children}</div>}
    </section>
  )
}

function EditorColorPicker({
  label,
  value,
  onChange,
  transparent = false,
  testId,
  className,
  variant = 'swatch',
}: {
  label: string
  value: string
  onChange(value: string): void
  transparent?: boolean
  testId?: string
  className?: string
  variant?: 'swatch' | 'compact'
}) {
  const { t } = useTranslation()
  const normalizedValue = normalizeHex(value) ?? '#ffffff'
  const compact = variant === 'compact'
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(normalizedValue))
  const [hexDraft, setHexDraft] = useState(() => normalizedValue.slice(1).toUpperCase())

  useEffect(() => {
    const next = normalizeHex(value) ?? '#ffffff'
    setHsv((current) => hsvToHex(current) === next ? current : hexToHsv(next))
    setHexDraft((current) => current.toLowerCase() === next.slice(1) ? current : next.slice(1).toUpperCase())
  }, [value])

  const commit = (next: HsvColor) => {
    const hex = hsvToHex(next)
    setHsv(next)
    setHexDraft(hex.slice(1).toUpperCase())
    onChange(hex)
  }

  const updateSaturationBrightness = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    commit({
      ...hsv,
      s: clamp((event.clientX - rect.left) / rect.width),
      v: 1 - clamp((event.clientY - rect.top) / rect.height),
    })
  }

  const updateHue = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    commit({ ...hsv, h: clamp((event.clientX - rect.left) / rect.width) * 360 })
  }

  const handleSaturationBrightnessKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.05 : 0.01
    const next = { ...hsv }
    if (event.key === 'ArrowLeft') next.s = clamp(next.s - step)
    else if (event.key === 'ArrowRight') next.s = clamp(next.s + step)
    else if (event.key === 'ArrowDown') next.v = clamp(next.v - step)
    else if (event.key === 'ArrowUp') next.v = clamp(next.v + step)
    else return
    event.preventDefault()
    commit(next)
  }

  const handleHueKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1
    let hue = hsv.h
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') hue -= step
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') hue += step
    else if (event.key === 'Home') hue = 0
    else if (event.key === 'End') hue = 360
    else return
    event.preventDefault()
    commit({ ...hsv, h: (hue + 360) % 360 })
  }

  const commitHexDraft = () => {
    const next = normalizeHex(hexDraft)
    if (next === null) {
      setHexDraft(normalizedValue.slice(1).toUpperCase())
      return
    }
    setHexDraft(next.slice(1).toUpperCase())
    if (next !== normalizedValue) {
      setHsv(hexToHsv(next))
      onChange(next)
    }
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={label}
            title={label}
            data-testid={testId}
            className={cn(
              compact
                ? 'relative grid size-6 shrink-0 place-items-center rounded-md border border-transparent bg-transparent p-1 transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none'
                : 'relative grid size-7 shrink-0 place-items-center rounded-[8px] border border-border/80 bg-muted/30 p-[3px] transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none',
              className,
            )}
          >
            <span
              aria-hidden="true"
              data-color={transparent ? 'transparent' : normalizedValue}
              className={cn(
                'size-full shrink-0 border border-border/70',
                compact ? 'rounded-[4px]' : 'rounded-[5px]',
              )}
              style={{ background: transparent ? CHECKERBOARD_BACKGROUND : normalizedValue }}
            />
          </button>
        }
      />
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={8}
        collisionAvoidance={{ side: 'shift', align: 'shift' }}
        className="w-[232px] p-2.5"
      >
        <div
          data-testid={testId ? `${testId}-popover` : 'image-editor-color-picker'}
          className="space-y-2.5"
        >
          <div
            role="slider"
            tabIndex={0}
            aria-label={t('production.editor.saturationBrightness')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.s * 100)}
            aria-valuetext={`${t('production.editor.saturationBrightness')} ${Math.round(hsv.s * 100)}%, ${Math.round(hsv.v * 100)}%`}
            data-editor-color-drag=""
            className="relative h-36 w-full touch-none cursor-crosshair overflow-hidden rounded-lg ring-1 ring-border/80 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
            onPointerDown={(event) => {
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              updateSaturationBrightness(event)
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                updateSaturationBrightness(event)
              }
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId)
              }
            }}
            onKeyDown={handleSaturationBrightnessKeyDown}
          >
            <span aria-hidden="true" className="pointer-events-none absolute inset-0"
              style={{ backgroundImage: 'linear-gradient(to right, #fff, transparent)' }} />
            <span aria-hidden="true" className="pointer-events-none absolute inset-0"
              style={{ backgroundImage: 'linear-gradient(to top, #000, transparent)' }} />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.3),0_2px_8px_rgba(0,0,0,0.35)]"
              style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
            />
          </div>

          <div
            role="slider"
            tabIndex={0}
            aria-label={t('production.editor.hue')}
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            data-editor-color-drag=""
            className="relative h-3 w-full touch-none cursor-ew-resize rounded-full ring-1 ring-border/70 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            style={{ backgroundImage: 'linear-gradient(to right, #ff0000, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000)' }}
            onPointerDown={(event) => {
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              updateHue(event)
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) updateHue(event)
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId)
              }
            }}
            onKeyDown={handleHueKeyDown}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.3),0_2px_8px_rgba(0,0,0,0.35)]"
              style={{ left: `${hsv.h / 360 * 100}%` }}
            />
          </div>

          <div className="flex h-7 items-center gap-2 rounded-lg border border-border/80 bg-background px-2 text-xs focus-within:border-ring">
            <span className="shrink-0 text-[10px] font-medium text-muted-foreground">Hex</span>
            <span aria-hidden="true" className="text-muted-foreground">#</span>
            <input
              type="text"
              aria-label={t('production.editor.hexColor')}
              data-editor-color-input=""
              maxLength={6}
              spellCheck={false}
              value={hexDraft}
              className="min-w-0 flex-1 bg-transparent font-mono text-xs uppercase tabular-nums outline-none"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                const nextDraft = event.currentTarget.value
                  .replace(/[^0-9a-f]/gi, '')
                  .slice(0, 6)
                  .toUpperCase()
                setHexDraft(nextDraft)
                if (nextDraft.length === 6) {
                  const next = `#${nextDraft.toLowerCase()}`
                  setHsv(hexToHsv(next))
                  onChange(next)
                }
              }}
              onBlur={commitHexDraft}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setHexDraft(normalizedValue.slice(1).toUpperCase())
                  event.currentTarget.blur()
                }
              }}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ColorField({ label, value, onChange }: {
  label: string
  value: string | null | undefined
  onChange(value: string | null): void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex h-7 items-center gap-2 px-1.5 text-xs">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <EditorColorPicker label={label} value={value ?? '#ffffff'} onChange={onChange} className="h-7 w-9" />
      <Button type="button" variant="ghost" size="xs" onClick={() => onChange(null)}>{t('production.editor.reset')}</Button>
    </div>
  )
}

function IconToggle({ label, pressed, className, onClick, children }: {
  label: string; pressed?: boolean | undefined; className?: string; onClick(): void; children: ReactNode
}) {
  return (
    <Button type="button" variant="ghost" size="icon-xs"
      className={cn(
        'size-7 rounded-md text-muted-foreground transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] hover:text-foreground aria-pressed:text-foreground dark:hover:bg-foreground/[0.135]',
        className,
      )}
      aria-label={label} aria-pressed={pressed} title={label} onClick={onClick}>
      {children}
    </Button>
  )
}

function FrameBackground({ value, onChange }: {
  value: ProductionImageEditorDocument['background']
  onChange(value: string | null): void
}) {
  const { t } = useTranslation()
  const previousColor = useRef('#ffffff')
  const transparent = value === null
  const color = value ?? previousColor.current
  const backgroundLabel = t('production.editor.background')
  const transparencyLabel = t('production.editor.transparent')
  const resetLabel = t('production.editor.reset')
  const headerButtonClass =
    'size-6 shrink-0 rounded-md text-muted-foreground transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] hover:text-foreground dark:hover:bg-foreground/[0.135]'
  return (
    <div className="space-y-1">
      <div className="flex h-6 items-center">
        <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-muted-foreground">{backgroundLabel}</span>
        <Button type="button" variant="ghost" size="icon-xs"
          aria-label={transparencyLabel} aria-pressed={transparent} title={transparencyLabel}
          className={cn(headerButtonClass, 'aria-pressed:text-foreground')}
          onClick={() => {
            if (!transparent) previousColor.current = value ?? '#ffffff'
            onChange(transparent ? previousColor.current : null)
          }}>
          <Checkerboard />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={resetLabel} title={resetLabel}
          className={headerButtonClass}
          disabled={!transparent && color === '#ffffff'} onClick={() => onChange('#ffffff')}>
          <ArrowsCounterClockwise />
        </Button>
      </div>
      <div className="flex h-8 items-center gap-1.5">
        <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
          <Swatches className="size-3.5" />
        </span>
        <EditorColorPicker
          label={backgroundLabel}
          value={color}
          transparent={transparent}
          onChange={onChange}
          testId="image-editor-frame-background-color"
          variant="compact"
        />
        <input
          aria-label={t('production.editor.hexColor')}
          title={t('production.editor.hexColor')}
          data-testid="image-editor-frame-background-value"
          readOnly
          value={transparent ? transparencyLabel : color.toUpperCase()}
          onClick={(event) => event.currentTarget.select()}
          onFocus={(event) => event.currentTarget.select()}
          className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 font-mono text-[10px] uppercase tabular-nums text-muted-foreground outline-none transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] focus:border-ring focus:bg-foreground/[0.135] focus:ring-2 focus:ring-ring/40"
        />
      </div>
    </div>
  )
}

export function ImageEditorFrameProperties({ document, crop, setCrop, patch, applyCrop, download }: {
  document: ProductionImageEditorDocument
  crop: EditorBounds | null
  setCrop(bounds: EditorBounds | null): void
  patch(patch: Partial<ProductionImageEditorDocument>): void
  applyCrop(): void
  download(): void
}) {
  const { t } = useTranslation()
  const locked = document.aspectLocked !== false
  const marginMax = Math.max(1, Math.floor(Math.min(document.width, document.height) / 2) - 1)
  const frame = crop ?? document
  const maxWidth = crop ? document.width - crop.x : IMAGE_EDITOR_MAX_SIZE
  const maxHeight = crop ? document.height - crop.y : IMAGE_EDITOR_MAX_SIZE
  const resize = (axis: 'width' | 'height', value: number) => {
    const dimensions = resizeEditorDimensions(frame, axis, value, locked, IMAGE_EDITOR_MAX_SIZE)
    if (crop) setCrop({ ...crop, width: Math.min(maxWidth, dimensions.width), height: Math.min(maxHeight, dimensions.height) })
    else patch(dimensions)
  }
  return (
    <div data-testid="image-editor-frame-properties" className="space-y-2">
      <Section title={t('production.editor.frame')} icon={<Hash />}>
        <div className="flex items-center gap-1.5">
          <RatioSelect name={t('production.editor.aspectRatio')} value={frame.width / frame.height} onChange={(ratio) => {
            const width = Math.max(1, Math.min(maxWidth, Math.round(frame.height * ratio), Math.floor(maxHeight * ratio)))
            const height = Math.max(1, Math.min(maxHeight, Math.round(width / ratio)))
            if (crop) setCrop({ ...crop, width, height })
            else patch({ width, height })
          }} />
          <IconToggle label={t('production.editor.snap')} pressed={document.snapping !== false}
            onClick={() => patch({ snapping: document.snapping === false })}><Magnet /></IconToggle>
          <IconToggle label={t('production.editor.margins')} pressed={document.showMargin === true}
            onClick={() => patch({ showMargin: !document.showMargin })}><Selection /></IconToggle>
          <IconToggle label={t('production.editor.crop')} pressed={crop !== null}
            onClick={() => setCrop(crop ? null : { x: 0, y: 0, width: document.width, height: document.height })}><Crop /></IconToggle>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
          <NumericField label="W" name={t('production.editor.frameWidth')} value={frame.width}
            min={1} max={maxWidth} labelClassName={AXIS_LABEL_CLASS}
            onChange={(value) => resize('width', value)} />
          <IconToggle label={t('production.editor.aspectLock')} pressed={locked} onClick={() => patch({ aspectLocked: !locked })}>
            {locked ? <LockKey /> : <LockKeyOpen />}
          </IconToggle>
          <NumericField label="H" name={t('production.editor.frameHeight')} value={frame.height}
            min={1} max={maxHeight} labelClassName={AXIS_LABEL_CLASS}
            onChange={(value) => resize('height', value)} />
        </div>
        {document.showMargin && <NumericField label={t('production.editor.margin')} value={Math.min(document.margin ?? 64, marginMax)}
          min={0} max={marginMax} suffix="px" onChange={(margin) => patch({ margin })} />}
        {crop && <>
          <div className="grid grid-cols-2 gap-1.5">
            <NumericField label="X" value={crop.x} min={0} max={document.width - crop.width}
              labelClassName={AXIS_LABEL_CLASS}
              onChange={(x) => setCrop({ ...crop, x })} />
            <NumericField label="Y" value={crop.y} min={0} max={document.height - crop.height}
              labelClassName={AXIS_LABEL_CLASS}
              onChange={(y) => setCrop({ ...crop, y })} />
          </div>
          <div className="flex justify-end gap-1">
            <Button type="button" size="xs" variant="ghost" onClick={() => setCrop(null)}>{t('production.editor.cancelCrop')}</Button>
            <Button type="button" size="xs" onClick={applyCrop}>{t('production.editor.applyCrop')}</Button>
          </div>
        </>}
      </Section>
      <Section title={t('production.editor.appearance')} icon={<PaintBrushBroad />}>
        <FrameBackground value={document.background} onChange={(background) => patch({ background })} />
      </Section>
      <Section title={t('production.editor.export')} icon={<DownloadSimple />}>
        <Button type="button" variant="outline" size="sm" onClick={download}><DownloadSimple />{t('production.editor.download')}</Button>
      </Section>
    </div>
  )
}

export function ImageEditorMultiSelectionProperties({
  count,
  align,
  remove,
}: {
  count: number
  align(alignment: EditorAlignment): void
  remove(): void
}) {
  const { t } = useTranslation()
  return (
    <div data-testid="image-editor-multi-selection-properties" className="space-y-2">
      <Section title={`${count} ${t('production.editor.layers')}`} icon={<SelectionAll />}>
        <p className="px-1.5 text-[11px] text-muted-foreground">
          {t('production.editor.alignmentHint')}
        </p>
        <div
          role="group"
          className="flex items-center justify-around gap-0.5 border-t border-border/60 pt-2 [&_button]:min-w-7 [&_button]:shrink"
        >
          {layerAlignmentGroups.map((group) => (
            <div
              key={group[0][0]}
              role="group"
              className="relative flex min-w-0 items-center justify-around gap-0.5 not-first:pl-2 not-first:before:absolute not-first:before:left-0 not-first:before:h-3 not-first:before:w-px not-first:before:bg-border"
            >
              {group.map(([direction, Icon]) => (
                <IconToggle
                  key={direction}
                  label={t(`production.editor.alignment.${direction}`)}
                  className="size-7 min-w-0 shrink"
                  onClick={() => align(direction)}
                >
                  <Icon className="size-4" />
                </IconToggle>
              ))}
            </div>
          ))}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={remove}
        >
          <Trash2 className="size-4" />
          {t('production.editor.deleteLayer')}
        </Button>
      </Section>
    </div>
  )
}

export function ImageEditorLayerProperties({
  layer, label, bounds, size, frame, patch, align, toggleSnap, fit, brushColor, brushWidth, setBrushColor, setBrushWidth,
  editTool, setEditTool, tolerance, setTolerance,
}: {
  layer: ProductionImageEditorLayer
  label: string
  bounds: EditorBounds
  size: { width: number; height: number }
  frame: ProductionImageEditorDocument
  patch(patch: LayerPatch): void
  align(alignment: EditorAlignment): void
  toggleSnap(): void
  fit(): void
  brushColor: string
  brushWidth: number
  setBrushColor(color: string): void
  setBrushWidth(width: number): void
  editTool: EditorImageTool | null
  setEditTool(tool: EditorImageTool | null): void
  tolerance: number
  setTolerance(value: number): void
}) {
  const { t } = useTranslation()
  const lockedRatio = layer.aspectLocked ?? layer.type !== 'text'
  const adjust = layer.type === 'image' ? layer.adjustments : undefined
  const dimensionLimit = IMAGE_EDITOR_MAX_SIZE * 4
  const LayerIcon = layer.type === 'text'
    ? TextT
    : layer.type === 'image'
      ? ImageSquare
      : layer.type === 'brush'
        ? PaintBrush
        : Shapes
  const setSize = (next: { width: number; height: number }) => {
    if (layer.type === 'brush') patch({
      scaleX: (layer.scaleX ?? 1) * next.width / size.width,
      scaleY: (layer.scaleY ?? 1) * next.height / size.height,
    })
    else patch(next)
  }
  const resize = (axis: 'width' | 'height', value: number) =>
    setSize(resizeEditorDimensions(size, axis, value, lockedRatio, dimensionLimit, EDITOR_MIN_SIZE))
  return (
    <div key={layer.id} data-testid="image-editor-layer-properties" className="space-y-2">
      <Section title={label} icon={<LayerIcon />}>
        <div className="flex gap-1.5">
          <IconToggle label={t('production.editor.lockLayer')} pressed={layer.locked === true}
            onClick={() => patch({ locked: !layer.locked })}>{layer.locked ? <LockKey /> : <LockKeyOpen />}</IconToggle>
          <input
            aria-label={t('production.editor.layerName')}
            defaultValue={layer.name ?? ''}
            placeholder={label}
            className="h-7 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 text-xs transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:bg-foreground/[0.135] focus:border-border focus:bg-foreground/[0.135] focus:outline-none"
            onBlur={(event) => {
              const name = event.currentTarget.value.trim()
              if (name !== (layer.name ?? '')) patch({ name })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
            }}
          />
        </div>
        <fieldset disabled={layer.locked} className="min-w-0 space-y-1.5 disabled:opacity-45">
          <div className="flex gap-1.5">
            <RatioSelect name={t('production.editor.aspectRatio')} value={size.width / size.height}
              onChange={(ratio) => setSize({ width: Math.max(EDITOR_MIN_SIZE, Math.min(dimensionLimit, Math.round(size.height * ratio))), height: size.height })} />
            <IconToggle label={t('production.editor.snap')} pressed={frame.snapping !== false}
              onClick={toggleSnap}><Magnet /></IconToggle>
            {layer.type === 'image' && <Button type="button" size="sm" variant="ghost" onClick={fit}>{t('production.editor.fitCanvas')}</Button>}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-1.5">
            <NumericField label="W" name={t('production.editor.width')} value={size.width}
              min={EDITOR_MIN_SIZE} max={dimensionLimit} labelClassName={AXIS_LABEL_CLASS}
              onChange={(value) => resize('width', value)} />
            <IconToggle label={t('production.editor.aspectLock')} pressed={lockedRatio} onClick={() => patch({ aspectLocked: !lockedRatio })}>
              {lockedRatio ? <LockKey /> : <LockKeyOpen />}
            </IconToggle>
            <NumericField label="H" name={t('production.editor.height')} value={size.height}
              min={EDITOR_MIN_SIZE} max={dimensionLimit} labelClassName={AXIS_LABEL_CLASS}
              onChange={(value) => resize('height', value)} />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <NumericField label="X" value={bounds.x} min={-dimensionLimit} max={dimensionLimit}
              labelClassName={AXIS_LABEL_CLASS}
              onChange={(x) => patch({ x: (layer.x ?? 0) + x - bounds.x })} />
            <NumericField label="Y" value={bounds.y} min={-dimensionLimit} max={dimensionLimit}
              labelClassName={AXIS_LABEL_CLASS}
              onChange={(y) => patch({ y: (layer.y ?? 0) + y - bounds.y })} />
          </div>
          <div>
            <div role="group" className="flex h-8 items-center gap-1 [&_button]:min-w-6 [&_button]:shrink">
              <IconToggle label={t('production.editor.flipHorizontal')} pressed={!!layer.flipX}
                onClick={() => patch({ flipX: !layer.flipX })}>
                <FlipHorizontal className="size-4" />
              </IconToggle>
              <IconToggle label={t('production.editor.flipVertical')} pressed={!!layer.flipY}
                onClick={() => patch({ flipY: !layer.flipY })}>
                <FlipVertical className="size-4" />
              </IconToggle>
              <span aria-hidden="true" className="mx-1 h-2.5 w-px shrink-0 bg-border" />
              <IconToggle label={t('production.editor.rotateClockwise')}
                onClick={() => patch({ rotation: (((layer.rotation ?? 0) + 90) % 360 + 360) % 360 })}>
                <ArrowClockwise className="size-4" />
              </IconToggle>
              <IconToggle label={t('production.editor.rotateCounterclockwise')}
                onClick={() => patch({ rotation: (((layer.rotation ?? 0) + 270) % 360 + 360) % 360 })}>
                <ArrowCounterClockwise className="size-4" />
              </IconToggle>
              <div className="ml-auto w-20 min-w-15">
                <NumericField compact showLabel={false} label={t('production.editor.rotation')} value={layer.rotation ?? 0}
                  min={-360} max={360} suffix="°" onChange={(rotation) => patch({ rotation })} />
              </div>
            </div>
            <div aria-hidden="true" className="h-2.5" />
            <div role="group" className="flex h-8 items-center justify-between gap-0.5">
              {layerAlignmentGroups.map((group, index) => (
                <div key={group[0][0]} className="contents">
                  {index > 0 && <span aria-hidden="true" className="mx-0.5 h-2.5 w-px shrink-0 bg-border" />}
                  <div role="group" className="flex min-w-0 items-center gap-0.5">
                    {group.map(([direction, Icon]) => (
                      <IconToggle key={direction} label={t(`production.editor.alignment.${direction}`)}
                        className="size-7 min-w-0 shrink" onClick={() => align(direction)}>
                        <Icon className="size-4" />
                      </IconToggle>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </fieldset>
      </Section>
      <fieldset disabled={layer.locked} className="min-w-0 space-y-2 disabled:opacity-45">
        {layer.type === 'text' && <Section title={t('production.editor.typography')} icon={<TextT />}>
          <Textarea aria-label={t('production.editor.textContent')} data-testid="image-editor-text-input"
            value={layer.text} rows={2} placeholder={t('production.editor.textPlaceholder')}
            className="max-h-28 min-h-12 resize-none text-xs" onChange={(event) => patch({ text: event.currentTarget.value })} />
          <div className="grid grid-cols-2 gap-1.5">
            <OptionSelect
              name={t('production.editor.fontFamily')}
              value={layer.fontFamily ?? fonts[0]!}
              options={fonts.map((font) => ({ value: font, label: font }))}
              onChange={(fontFamily) => patch({ fontFamily })}
            />
            <OptionSelect
              name={t('production.editor.fontWeight')}
              value={layer.fontWeight ?? 'normal'}
              options={(['normal', '500', '600', 'bold'] as const).map((weight) => ({
                value: weight,
                label: t(`production.editor.weights.${weight}`),
              }))}
              onChange={(fontWeight) => patch({ fontWeight })}
            />
          </div>
          <NumericField label={t('production.editor.fontSize')} value={layer.fontSize} min={8} max={400} suffix="px"
            onChange={(fontSize) => patch({ fontSize })} />
          <NumericField label={t('production.editor.lineHeight')} value={layer.lineHeight ?? 1} min={0.5} max={4} step={0.05}
            onChange={(lineHeight) => patch({ lineHeight })} />
          <NumericField label={t('production.editor.letterSpacing')} value={layer.letterSpacing ?? 0} min={-20} max={100} step={0.1} suffix="px"
            onChange={(letterSpacing) => patch({ letterSpacing })} />
          <div className="flex items-center gap-1">
            <IconToggle label={t('production.editor.weights.bold')} pressed={layer.fontWeight === 'bold'}
              onClick={() => patch({ fontWeight: layer.fontWeight === 'bold' ? 'normal' : 'bold' })}><TextB /></IconToggle>
            <IconToggle label={t('production.editor.italic')} pressed={!!layer.italic}
              onClick={() => patch({ italic: !layer.italic })}><TextItalic /></IconToggle>
            <OptionSelect
              name={t('production.editor.textAlignment')}
              value={layer.align ?? 'left'}
              options={[
                { value: 'left', label: t('production.editor.alignment.left') },
                { value: 'center', label: t('production.editor.alignment.centerX') },
                { value: 'right', label: t('production.editor.alignment.right') },
              ]}
              onChange={(align) => patch({ align })}
              className="flex-1"
            />
            <OptionSelect
              name={t('production.editor.verticalAlignment')}
              value={layer.verticalAlign ?? 'top'}
              options={[
                { value: 'top', label: t('production.editor.alignment.top') },
                { value: 'middle', label: t('production.editor.alignment.centerY') },
                { value: 'bottom', label: t('production.editor.alignment.bottom') },
              ]}
              onChange={(verticalAlign) => patch({ verticalAlign })}
              className="flex-1"
            />
          </div>
          <ColorField label={t('production.editor.color')} value={layer.color} onChange={(color) => patch({ color: color ?? '#ffffff' })} />
        </Section>}
        {(layer.type === 'shape' || layer.type === 'vector') && <Section title={t('production.editor.shape')} icon={<Shapes />}>
          <ColorField label={t('production.editor.fill')} value={layer.fill}
            onChange={(fill) => patch({ fill: fill ?? undefined })} />
          <ColorField label={t('production.editor.stroke')} value={layer.stroke}
            onChange={(stroke) => patch({ stroke: stroke ?? undefined })} />
          <NumericField label={t('production.editor.strokeWidth')} value={layer.strokeWidth ?? 0}
            min={0} max={64} suffix="px" onChange={(strokeWidth) => patch({ strokeWidth })} />
          {layer.type === 'shape' && layer.shape === 'rectangle' && (
            <NumericField label={t('production.editor.cornerRadius')} value={layer.cornerRadius ?? 0}
              min={0} max={512} suffix="px" onChange={(cornerRadius) => patch({ cornerRadius })} />
          )}
          {layer.type === 'vector' && (
            <Button type="button" variant={layer.closed ? 'secondary' : 'outline'} size="xs"
              aria-pressed={layer.closed === true}
              onClick={() => patch({ closed: layer.closed !== true })}>
              {t('production.editor.closePath')}
            </Button>
          )}
        </Section>}
        <Section title={t('production.editor.appearance')} icon={<PaintBrushBroad />}>
          {(layer.type === 'image' || layer.type === 'text') && <ColorField label={t('production.editor.background')} value={layer.background}
            onChange={(background) => patch({ background: background ?? undefined })} />}
          <div className="flex h-7 items-center justify-between gap-2 px-1.5 text-xs">
            <span className="shrink-0 text-muted-foreground">{t('production.editor.blendMode')}</span>
            <OptionSelect
              name={t('production.editor.blendMode')}
              value={layer.blendMode ?? 'source-over'}
              options={blendModes.map((mode) => ({
                value: mode,
                label: t(`production.editor.blend.${mode}`),
              }))}
              onChange={(blendMode) => patch({ blendMode })}
              className="max-w-40"
            />
          </div>
          <NumericField label={t('production.editor.opacity')} value={layer.opacity * 100} min={0} max={100} suffix="%"
            onChange={(value) => patch({ opacity: value / 100 })} />
        </Section>
        {layer.type === 'brush' && <Section title={t('production.editor.draw')} icon={<PaintBrush />}>
          <ColorField label={t('production.editor.brushColor')} value={brushColor} onChange={(color) => setBrushColor(color ?? '#ff5a3c')} />
          <NumericField label={t('production.editor.brushSize')} value={brushWidth} min={1} max={120} suffix="px" onChange={setBrushWidth} />
          <div className="flex flex-wrap gap-1">
            <Button type="button" variant="outline" size="xs" disabled={!layer.strokes.length}
              onClick={() => patch({ strokes: layer.strokes.slice(0, -1) })}>{t('production.editor.undoStroke')}</Button>
            <Button type="button" variant="outline" size="xs" disabled={!layer.strokes.length}
              onClick={() => patch({ strokes: [] })}>{t('production.editor.clearStrokes')}</Button>
          </div>
        </Section>}
        {layer.type === 'image' && <Section title={t('production.editor.adjustments')} icon={<SlidersHorizontal />}>
          {(['exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'tint', 'temperature'] as const).map((key) => (
            <NumericField key={key} label={t(`production.editor.adjustment.${key}`)} value={adjust?.[key] ?? 0} min={-100} max={100}
              onChange={(value) => patch({ adjustments: { ...adjust, [key]: value } })} />
          ))}
          <NumericField label={t('production.editor.adjustment.blur')} value={adjust?.blur ?? 0} min={0} max={40} suffix="px"
            onChange={(blur) => patch({ adjustments: { ...adjust, blur } })} />
          <NumericField label={t('production.editor.adjustment.pixelSize')} value={adjust?.pixelSize ?? 1} min={1} max={48} suffix="px"
            onChange={(pixelSize) => patch({ adjustments: { ...adjust, pixelSize } })} />
          <div className="flex h-7 items-center justify-between gap-2 px-1.5 text-xs">
            <span className="shrink-0 text-muted-foreground">{t('production.editor.filter')}</span>
            <OptionSelect
              name={t('production.editor.filter')}
              value={adjust?.filter ?? 'none'}
              options={(['none', 'grayscale', 'sepia', 'invert', 'emboss', 'posterize'] as const).map((filter) => ({
                value: filter,
                label: t(`production.editor.filters.${filter}`),
              }))}
              onChange={(filter) => patch({ adjustments: { ...adjust, filter } })}
              className="max-w-40"
            />
          </div>
          <Button type="button" variant="ghost" size="xs" disabled={!adjust} onClick={() => patch({ adjustments: undefined })}>
            {t('production.editor.reset')}
          </Button>
        </Section>}
        {layer.type === 'image' && <Section title={t('production.editor.editPixels')} icon={<EraserIcon />}>
          <ColorField label={t('production.editor.colorKey')} value={adjust?.keyColor}
            onChange={(color) => patch({ adjustments: { ...adjust, keyColor: color ?? undefined } })} />
          <NumericField label={t('production.editor.tolerance')} value={adjust?.keyTolerance ?? 15} min={0} max={100} suffix="%"
            onChange={(keyTolerance) => patch({ adjustments: { ...adjust, keyTolerance } })} />
          <div className="flex flex-wrap gap-1">
            <Button type="button" variant={editTool === 'erase' ? 'secondary' : 'outline'} size="xs" aria-pressed={editTool === 'erase'}
              onClick={() => setEditTool(editTool === 'erase' ? null : 'erase')}>{t('production.editor.erase')}</Button>
            <Button type="button" variant={editTool === 'removePixels' ? 'secondary' : 'outline'} size="xs" aria-pressed={editTool === 'removePixels'}
              onClick={() => setEditTool(editTool === 'removePixels' ? null : 'removePixels')}>{t('production.editor.removePixels')}</Button>
          </div>
          {editTool === 'erase' && <NumericField label={t('production.editor.brushSize')} value={brushWidth} min={1} max={120} suffix="px" onChange={setBrushWidth} />}
          {editTool === 'removePixels' && <NumericField label={t('production.editor.pixelTolerance')} value={tolerance} min={0} max={100} suffix="%" onChange={setTolerance} />}
          {(layer.eraserStrokes?.length || layer.pixelRemovals?.length) ? (
            <Button type="button" variant="ghost" size="xs" onClick={() => patch({ eraserStrokes: undefined, pixelRemovals: undefined })}>
              {t('production.editor.restorePixels')}
            </Button>
          ) : null}
        </Section>}
      </fieldset>
    </div>
  )
}
