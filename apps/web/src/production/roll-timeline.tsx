import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { DEFAULT_ROLL_BUDGET_SEC, ROLL_MAX_SEC } from '@dreamloom/script-core'
import type { ProductionShot } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { snapSliderValue } from '@/lib/hooks/use-slider'
import { useProductionFlow } from './flow-context.js'
import { SEGMENT_MIN_SEC } from './flow-model.js'

/** 段间分界/末尾柄的键盘步进(秒):时间最小单位是 1s。 */
export const TIMELINE_STEP_SEC = 1

/** 分镜段配色:七色循环(0 起取模),segment=时间轴段块与分镜数字徽标,dot=旧圆点样式。 */
export const SEGMENT_PALETTE = [
  { segment: 'bg-sky-500/25 text-sky-800 dark:text-sky-200', dot: 'bg-sky-500' },
  { segment: 'bg-amber-500/30 text-amber-800 dark:text-amber-200', dot: 'bg-amber-500' },
  { segment: 'bg-violet-500/25 text-violet-800 dark:text-violet-200', dot: 'bg-violet-500' },
  { segment: 'bg-emerald-500/25 text-emerald-800 dark:text-emerald-200', dot: 'bg-emerald-500' },
  { segment: 'bg-rose-500/25 text-rose-800 dark:text-rose-200', dot: 'bg-rose-500' },
  { segment: 'bg-cyan-500/25 text-cyan-800 dark:text-cyan-200', dot: 'bg-cyan-500' },
  { segment: 'bg-orange-500/25 text-orange-800 dark:text-orange-200', dot: 'bg-orange-600' },
] as const

/** 卷内第 index 段(0 起)的配色。 */
export function segmentColor(index: number): (typeof SEGMENT_PALETTE)[number] {
  return SEGMENT_PALETTE[((index % SEGMENT_PALETTE.length) + SEGMENT_PALETTE.length) % SEGMENT_PALETTE.length]!
}

/** 分界柄与末尾柄共用同一套样式:平时适中(after:inset-y-1.5),拖动中长高但不顶满,白色不变。 */
const HANDLE_CLASS = cn(
  'absolute inset-y-0 z-10 w-3 -translate-x-1/2 cursor-ew-resize touch-none outline-none',
  'after:absolute after:left-1/2 after:w-1 after:-translate-x-1/2 after:rounded-full',
  'after:transition-[top,bottom] after:duration-150',
  'after:bg-white after:shadow-sm',
)
const HANDLE_IDLE = 'after:inset-y-1.5'
const HANDLE_ACTIVE = 'after:inset-y-1'

/** 拖动中是不吸附的浮点秒,显示四舍五入到整数——与松手吸附后的落库值一致。 */
const fmtSec = (sec: number) => Math.round(sec)

const round6 = (value: number) => Number(value.toFixed(6))

/**
 * 段间分界拖动:扩展左段先挪用剩余时长余额(maxSec - Σ,整卷总长变长、
 * 右段宽度不变),余额耗尽后再压缩右段;收缩左段把时长归还余额,右段不动。
 * 左段不得跌破 minSec,右段最多被压到 minSec。
 */
export function moveBoundary(
  durations: number[],
  boundary: number,
  deltaSec: number,
  minSec = SEGMENT_MIN_SEC,
  maxSec = ROLL_MAX_SEC,
): number[] {
  const left = durations[boundary]
  const right = durations[boundary + 1]
  if (left === undefined || right === undefined || !Number.isFinite(deltaSec)) return durations
  const total = durations.reduce((sum, d) => sum + d, 0)
  const remainder = Math.max(0, maxSec - total)
  // 扩展上限 = 余额 + 右段可让出的部分;收缩上限 = 左段压到 minSec。
  const clamped = Math.min(remainder + (right - minSec), Math.max(minSec - left, deltaSec))
  const grow = Math.max(0, clamped)
  // 挪用余额的部分不动右段;超出余额的部分从右段扣。
  const fromRight = grow - Math.min(grow, remainder)
  const next = durations.slice()
  next[boundary] = round6(left + clamped)
  next[boundary + 1] = round6(right - fromRight)
  return next
}

/** 末尾柄:只调整最后一段,整卷总长被 maxSec 夹住。 */
export function trimLastSegment(
  durations: number[],
  nextLastSec: number,
  minSec = SEGMENT_MIN_SEC,
  maxSec = ROLL_MAX_SEC,
): number[] {
  const last = durations[durations.length - 1]
  if (last === undefined || !Number.isFinite(nextLastSec)) return durations
  const rest = durations.slice(0, -1).reduce((sum, d) => sum + d, 0)
  const next = durations.slice()
  next[next.length - 1] = round6(Math.min(maxSec - rest, Math.max(minSec, nextLastSec)))
  return next
}

type DragStart =
  | { kind: 'boundary'; index: number; base: number[] }
  | { kind: 'end'; base: number[] }

type DragState = DragStart & { startX: number }

/**
 * 整卷多段时长轴(Laper 式统一设置):bar 宽 = 卷总时长预算(budgetSec),
 * 每段一个分镜;段间分界柄扩展左段时先挪用剩余时长余额,余额耗尽再压缩
 * 右段,收缩则归还余额;末尾柄调整整卷总长。
 * 拖动中走本地 draft 且不吸附(顺滑跟手),松手才吸附到 1s 刻度落库,
 * 避免每次 pointermove 都刷 CRDT。
 */
export function RollTimeline({
  shots,
  budgetSec = DEFAULT_ROLL_BUDGET_SEC,
  testId,
}: {
  shots: ProductionShot[]
  /** 整卷总时长预算(秒),bar 宽度与末尾柄上限都按它。 */
  budgetSec?: number
  testId?: string
}) {
  const { t } = useTranslation()
  const { session } = useProductionFlow()
  const trackRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const [draft, setDraft] = useState<number[] | null>(null)
  // 正在拖的柄('divider-<i>' / 'end'):拖动中柄变高。
  const [activeHandle, setActiveHandle] = useState<string | null>(null)

  if (shots.length === 0) return null

  const durations = draft ?? shots.map((shot) => (shot.durationMs ?? 0) / 1000)
  const total = durations.reduce((sum, d) => sum + d, 0)

  const commit = (next: number[]) => {
    shots.forEach((shot, index) => {
      const ms = Math.round((next[index] ?? 0) * 1000)
      if ((shot.durationMs ?? 0) === ms) return
      const latest = session.getProductionShot(shot.id)
      if (latest) session.upsertProductionShot({ ...latest, durationMs: ms })
    })
    setDraft(null)
  }

  const pxToSec = (dx: number) => {
    const width = trackRef.current?.getBoundingClientRect().width ?? 0
    return width > 0 ? (dx / width) * budgetSec : 0
  }

  // 拖动中:原始位移直接映射,不吸附,保证跟手顺滑。
  const applyDrag = (state: DragState, clientX: number) => {
    const delta = pxToSec(clientX - state.startX)
    if (state.kind === 'boundary') {
      return moveBoundary(state.base, state.index, delta, SEGMENT_MIN_SEC, budgetSec)
    }
    return trimLastSegment(state.base, (state.base[state.base.length - 1] ?? 0) + delta, SEGMENT_MIN_SEC, budgetSec)
  }

  const onPointerDown = (handleId: string, state: DragStart) => (event: PointerEvent<HTMLButtonElement>) => {
    dragRef.current = { ...state, startX: event.clientX }
    setActiveHandle(handleId)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current
    if (!state) return
    setDraft(applyDrag(state, event.clientX))
  }

  const onPointerUp = () => {
    const state = dragRef.current
    dragRef.current = null
    setActiveHandle(null)
    if (!state || !draft) return
    // 松手才吸附:draft 相对 base 的位移 snap 到整秒,再从 base 重算,保证
    // 两段此消彼长/预算上限在吸附后依然成立。
    const snapDelta = (moved: number) =>
      snapSliderValue(moved, -budgetSec, budgetSec, TIMELINE_STEP_SEC)
    if (state.kind === 'boundary') {
      const moved = (draft[state.index] ?? 0) - (state.base[state.index] ?? 0)
      commit(moveBoundary(state.base, state.index, snapDelta(moved), SEGMENT_MIN_SEC, budgetSec))
    } else {
      const lastIndex = state.base.length - 1
      const moved = (draft[lastIndex] ?? 0) - (state.base[lastIndex] ?? 0)
      commit(trimLastSegment(state.base, (state.base[lastIndex] ?? 0) + snapDelta(moved), SEGMENT_MIN_SEC, budgetSec))
    }
  }

  const onDividerKey = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const left = durations[index] ?? 0
    const right = durations[index + 1] ?? 0
    const remainder = Math.max(0, budgetSec - total)
    const deltas: Record<string, number> = {
      ArrowLeft: -TIMELINE_STEP_SEC,
      ArrowDown: -TIMELINE_STEP_SEC,
      ArrowRight: TIMELINE_STEP_SEC,
      ArrowUp: TIMELINE_STEP_SEC,
      // Home/End:左段压到最小 / 左段吃到最满(挪用全部余额 + 右段压到最小)。
      Home: SEGMENT_MIN_SEC - left,
      End: remainder + (right - SEGMENT_MIN_SEC),
    }
    const delta = deltas[event.key]
    if (delta === undefined) return
    event.preventDefault()
    commit(moveBoundary(durations, index, delta, SEGMENT_MIN_SEC, budgetSec))
  }

  const onEndKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = durations[durations.length - 1] ?? 0
    const rest = total - last
    const targets: Record<string, number> = {
      ArrowLeft: last - TIMELINE_STEP_SEC,
      ArrowDown: last - TIMELINE_STEP_SEC,
      ArrowRight: last + TIMELINE_STEP_SEC,
      ArrowUp: last + TIMELINE_STEP_SEC,
      Home: SEGMENT_MIN_SEC,
      End: budgetSec - rest,
    }
    const target = targets[event.key]
    if (target === undefined) return
    event.preventDefault()
    commit(trimLastSegment(durations, target, SEGMENT_MIN_SEC, budgetSec))
  }

  // 各段的累计起点(秒),用于绝对定位段块与分界柄。
  const starts: number[] = []
  durations.reduce((sum, d, i) => {
    starts[i] = sum
    return sum + d
  }, 0)

  const pct = (sec: number) => `${(sec / budgetSec) * 100}%`
  const hasRemainder = total < budgetSec - 1e-6

  return (
    <div className="nodrag flex flex-col gap-1" data-testid={testId}>
      <div
        ref={trackRef}
        className="relative h-7 overflow-visible rounded-md bg-muted/60"
      >
        {durations.map((dur, index) => (
          <div
            key={shots[index]!.id}
            className={cn(
              'absolute inset-y-0 flex items-center justify-center overflow-hidden',
              'text-[10px] font-medium tabular-nums',
              segmentColor(index).segment,
              // 轨道是 rounded-md:首段补左圆角;占满预算时末段补右圆角,
              // 否则右圆角由余量区收尾,两边保持一致。
              index === 0 && 'rounded-l-md',
              !hasRemainder && index === durations.length - 1 && 'rounded-r-md',
            )}
            style={{ left: pct(starts[index] ?? 0), width: pct(dur) }}
          >
            {dur >= 1 && <span className="pointer-events-none select-none">{fmtSec(dur)}s</span>}
          </div>
        ))}
        {/* 预算内剩余时长。 */}
        {hasRemainder && (
          <div
            className="pointer-events-none absolute inset-y-0 flex items-center justify-center rounded-r-md text-[10px] tabular-nums text-muted-foreground/70"
            style={{ left: pct(total), width: pct(budgetSec - total) }}
          >
            {budgetSec - total >= 2 && `${fmtSec(budgetSec - total)}s`}
          </div>
        )}
        {durations.slice(0, -1).map((leftDur, index) => (
          <button
            key={shots[index]!.id}
            type="button"
            role="slider"
            aria-label={t('production.timeline.dividerAria', { left: index + 1, right: index + 2 })}
            aria-valuemin={SEGMENT_MIN_SEC}
            aria-valuemax={round6(
              leftDur +
                Math.max(0, budgetSec - total) +
                (durations[index + 1] ?? 0) -
                SEGMENT_MIN_SEC,
            )}
            aria-valuenow={fmtSec(leftDur)}
            aria-valuetext={`${fmtSec(leftDur)}s / ${fmtSec(durations[index + 1] ?? 0)}s`}
            className={cn(HANDLE_CLASS, activeHandle === `divider-${index}` ? HANDLE_ACTIVE : HANDLE_IDLE)}
            style={{ left: pct((starts[index] ?? 0) + leftDur) }}
            data-testid={testId !== undefined ? `${testId}-divider-${index}` : undefined}
            onKeyDown={onDividerKey(index)}
            onPointerCancel={onPointerUp}
            onPointerDown={onPointerDown(`divider-${index}`, { kind: 'boundary', index, base: durations })}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          />
        ))}
        <button
          type="button"
          role="slider"
          aria-label={t('production.timeline.totalAria')}
          aria-valuemin={round6(total - (durations[durations.length - 1] ?? 0) + SEGMENT_MIN_SEC)}
          aria-valuemax={budgetSec}
          aria-valuenow={fmtSec(total)}
          aria-valuetext={`${fmtSec(total)}s`}
          className={cn(HANDLE_CLASS, activeHandle === 'end' ? HANDLE_ACTIVE : HANDLE_IDLE)}
          style={{ left: pct(Math.min(total, budgetSec)) }}
          data-testid={testId !== undefined ? `${testId}-end` : undefined}
          onKeyDown={onEndKey}
          onPointerCancel={onPointerUp}
          onPointerDown={onPointerDown('end', { kind: 'end', base: durations })}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
      </div>
    </div>
  )
}
