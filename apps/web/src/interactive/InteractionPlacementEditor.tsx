import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import {
  ArrowSquareDown, ArrowSquareDownLeft, ArrowSquareDownRight, ArrowSquareLeft, ArrowSquareRight,
  ArrowSquareUp, ArrowSquareUpLeft, ArrowSquareUpRight, CrosshairSimple, FrameCorners,
} from '@phosphor-icons/react'
import { getInteractionPlacementRect, type FilmInteractionPlacement } from '@dreamloom/wrangler'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useInteractiveLabels } from './interactive-labels.js'

const defaultPlacement: FilmInteractionPlacement = { anchor: 'center', offsetX: 0, offsetY: 0, size: 55 }
const anchors = [
  ['top-left', 'placementTopLeft', ArrowSquareUpLeft],
  ['top-center', 'placementTopCenter', ArrowSquareUp],
  ['top-right', 'placementTopRight', ArrowSquareUpRight],
  ['center-left', 'placementCenterLeft', ArrowSquareLeft],
  ['center', 'placementCenter', CrosshairSimple],
  ['center-right', 'placementCenterRight', ArrowSquareRight],
  ['bottom-left', 'placementBottomLeft', ArrowSquareDownLeft],
  ['bottom-center', 'placementBottomCenter', ArrowSquareDown],
  ['bottom-right', 'placementBottomRight', ArrowSquareDownRight],
] as const

function PlacementNumber({ label, prefix, value, min, max, onChange }: {
  label: string
  prefix: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      <span>{label}</span>
      <span className="flex h-8 min-w-0 items-center gap-2 rounded-md border bg-background px-2 focus-within:border-ring">
        <span aria-hidden="true" className="font-mono font-medium">{prefix}</span>
        <Input type="text" inputMode="decimal" value={draft ?? value}
          className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-right font-mono text-sm text-foreground dark:bg-transparent"
          onChange={({ currentTarget }) => {
            const text = currentTarget.value
            if (!/^-?\d*$/.test(text)) return
            setDraft(text)
            const next = Number(text)
            if (text && next >= min && next <= max && Number.isInteger(next)) onChange(next)
          }}
          onBlur={() => {
            if (draft && Number.isFinite(Number(draft))) onChange(Math.max(min, Math.min(max, Number(draft))))
            setDraft(null)
          }} />
        <span aria-hidden="true" className="font-mono">%</span>
      </span>
    </label>
  )
}

export function InteractionPlacementEditor({ value, aspectRatio, onChange }: {
  value: FilmInteractionPlacement | undefined
  aspectRatio: '16:9' | '9:16' | undefined
  onChange: (value: FilmInteractionPlacement | undefined) => void
}) {
  const labels = useInteractiveLabels()
  const portrait = aspectRatio === '9:16'
  const bounds = { x: 0, y: 0, width: portrait ? 9 : 16, height: portrait ? 16 : 9 }
  const region = value && getInteractionPlacementRect(bounds, value)
  const anchorIndex = value ? anchors.findIndex(([anchor]) => anchor === value.anchor) : -1
  const anchorX = (anchorIndex % 3) / 2
  const anchorY = Math.floor(anchorIndex / 3) / 2

  return (
    <div className="grid overflow-hidden rounded-xl border border-border sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col bg-zinc-950 text-zinc-200">
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
          <span className="flex items-center gap-2 text-xs font-medium">
            <FrameCorners aria-hidden="true" className="size-4 text-zinc-400" />
            {labels.placementCanvas}
          </span>
          <span className="rounded-sm bg-white/10 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
            {aspectRatio ?? '16:9'}
          </span>
        </div>
        <div className="grid min-h-52 flex-1 place-items-center bg-[radial-gradient(circle,#ffffff20_1px,transparent_1px)] bg-size-[16px_16px] p-5 sm:min-h-76">
          <div role="img" aria-label={labels.placementPreview}
            className="relative w-full border border-white/20 bg-zinc-900 shadow-lg shadow-black/30"
            style={{ aspectRatio: `${bounds.width} / ${bounds.height}`, maxWidth: portrait ? 144 : 360 }}>
            <div aria-hidden="true" className="absolute inset-y-0 left-1/2 border-l border-dashed border-white/15" />
            <div aria-hidden="true" className="absolute inset-x-0 top-1/2 border-t border-dashed border-white/15" />
            {region && (
              <div className="absolute grid place-items-center border border-sky-400 bg-sky-400/15"
                style={{
                  left: `${100 * region.x / bounds.width}%`, top: `${100 * region.y / bounds.height}%`,
                  width: `${100 * region.width / bounds.width}%`, height: `${100 * region.height / bounds.height}%`,
                }}>
                <span aria-hidden="true" className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-900 bg-sky-300"
                  style={{ left: `${100 * anchorX}%`, top: `${100 * anchorY}%` }} />
                <span className="max-w-full truncate px-1 text-center text-[11px] font-medium text-sky-100">
                  {labels.componentSection}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="grid min-h-0 min-w-0 content-start gap-3 border-t bg-muted/25 p-3 sm:border-t-0 sm:border-s sm:overflow-y-auto sm:[contain:size]">
        {value ? (
          <>
            <RadioGroup aria-label={labels.placementAnchor} value={value.anchor}
              className="grid w-full grid-cols-3 gap-1 rounded-lg border bg-background p-1"
              onValueChange={(anchor) => onChange({ ...value, anchor })}>
              {anchors.map(([anchor, label, Icon]) => (
                <Radio.Root key={anchor} value={anchor} aria-label={labels[label]} title={labels[label]}
                  className="grid h-12 min-w-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-sky-100 aria-checked:text-sky-700 aria-checked:hover:bg-sky-100 dark:aria-checked:bg-sky-950 dark:aria-checked:text-sky-300 dark:aria-checked:hover:bg-sky-950">
                  <Icon aria-hidden="true" weight={value.anchor === anchor ? 'fill' : 'regular'} className="size-5" />
                </Radio.Root>
              ))}
            </RadioGroup>
            <div className="grid grid-cols-2 gap-2.5 border-t pt-2">
              <PlacementNumber label={labels.placementOffsetX} prefix="X" min={-100} max={100} value={value.offsetX}
                onChange={(offsetX) => onChange({ ...value, offsetX })} />
              <PlacementNumber label={labels.placementOffsetY} prefix="Y" min={-100} max={100} value={value.offsetY}
                onChange={(offsetY) => onChange({ ...value, offsetY })} />
            </div>
            <label className="grid gap-1.5 border-t pt-2 text-xs">
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">{labels.placementSize}</span>
                <span aria-hidden="true" className="font-mono tabular-nums">{value.size}%</span>
              </span>
              <input aria-valuetext={`${value.size}%`} type="range" min={25} max={100} value={value.size}
                className="h-4 w-full cursor-pointer accent-sky-600 dark:accent-sky-400"
                onChange={(event) => onChange({ ...value, size: event.currentTarget.valueAsNumber })} />
            </label>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{labels.placementDefault}</p>
            <Button type="button" variant="outline" size="sm" className="justify-self-start"
              onClick={() => onChange(defaultPlacement)}>{labels.placementCustomize}</Button>
          </>
        )}
      </div>
    </div>
  )
}
