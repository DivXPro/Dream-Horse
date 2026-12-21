import { useEffect, useRef, useState } from 'react'

/**
 * 正文显示节奏。
 *
 * 上游(DeepSeek `deepseek-flash` 实测)会在思考结束后把整段正文一次性推完:
 * 146 个 content delta 挤在 0.54s 内,200+ 字/秒。传输层没有缓冲——直连官方
 * 接口和经过 Vite 代理的时间分布一致——但视觉上就是「一下子打印出来」。
 *
 * 这里对"已经到达的文本"做显示节流:按稳定速度吐字,积压多时自动加速,
 * 保证不会把整体阅读时间拖长;流结束后剩余积压快速排空。上游本来就是慢速
 * 流式时(积压 ≈ 0),这里不会额外放慢。
 */

/** 稳定吐字速度(字/秒)。比常见上游流式速度略低,只负责平滑突发。 */
const BASE_CPS = 55
/**
 * 积压超过这个字数就启动追赶:此时按「积压 / CATCHUP_SECONDS」加速,
 * 指数衰减到阈值后再回落到 BASE_CPS。300 字突发约 2s 追平,
 * 5000 字也只要 ~4s,不会把整体阅读拖长。
 */
const CATCHUP_THRESHOLD = 12
const CATCHUP_SECONDS = 0.6
/** 追赶速度上限,避免超大积压时一帧跳一大段。 */
const MAX_CPS = 900
/**
 * 流结束后的收尾:剩余文本至少按 FINISH_MIN_CPS 补齐,让收尾仍然像在流式输出;
 * 长文本用 FINISH_TAIL_SECONDS 兜底(最多 6s 排空),不会一帧整段蹦出。
 */
const FINISH_MIN_CPS = 110
const FINISH_TAIL_SECONDS = 6
/** 状态提交间隔:30fps 足够顺,比逐帧重解析 markdown 省一半渲染。 */
const COMMIT_INTERVAL_MS = 33

/**
 * 下一帧应显示到第几个字符。纯函数,便于单测覆盖节奏规则。
 * 至少前进 1 个字符,绝不越过目标长度。
 */
export function nextRevealIndex(
  current: number,
  targetLength: number,
  dtMs: number,
  streaming: boolean,
): number {
  if (current >= targetLength) return targetLength
  const backlog = targetLength - current
  if (!streaming) {
    // 流已结束:剩余文本至少按 FINISH_MIN_CPS 补齐(尾巴仍是连续输出),
    // 积压很大时按 1.2s 排空,整体收尾不会拖长。
    const charsPerSecond = Math.max(FINISH_MIN_CPS, backlog / FINISH_TAIL_SECONDS)
    const step = Math.max(1, Math.round((charsPerSecond * dtMs) / 1000))
    return Math.min(targetLength, current + step)
  }
  let charsPerSecond = BASE_CPS
  if (backlog > CATCHUP_THRESHOLD) {
    charsPerSecond = Math.min(MAX_CPS, backlog / CATCHUP_SECONDS)
  }
  const step = Math.max(1, Math.round((charsPerSecond * dtMs) / 1000))
  return Math.min(targetLength, current + step)
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** 不让截断点落在代理对中间(emoji / 生僻字会变成半个字符)。 */
function safeSlice(text: string, length: number): string {
  if (length >= text.length) return text
  let end = Math.max(0, length)
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff && end < text.length) end += 1
  return text.slice(0, end)
}

/**
 * 返回用于渲染的文本:流式中的消息按节奏增长,非流式消息原样返回。
 * 数据不延迟——流结束后立即补齐,只是不让突发文本一帧全出。
 */
export function useSmoothedText(text: string, streaming: boolean): string {
  const [revealed, setRevealed] = useState(() =>
    streaming && !prefersReducedMotion() ? 0 : text.length,
  )
  const revealedRef = useRef(revealed)

  useEffect(() => {
    const settle = () => {
      revealedRef.current = text.length
      setRevealed(text.length)
    }
    // 减少动态效果:不做打字动画,直接整段显示。
    if (prefersReducedMotion()) {
      settle()
      return
    }
    // 文本被替换/回滚(重新生成、编辑)时不要回退到旧进度。
    if (revealedRef.current > text.length) {
      settle()
      return
    }
    if (revealedRef.current >= text.length) return

    let frame = 0
    let last = performance.now()
    let lastCommit = last - COMMIT_INTERVAL_MS
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100)
      last = now
      const next = nextRevealIndex(revealedRef.current, text.length, dt, streaming)
      revealedRef.current = next
      if (now - lastCommit >= COMMIT_INTERVAL_MS || next >= text.length) {
        lastCommit = now
        setRevealed(next)
      }
      if (next < text.length) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [text, streaming])

  if (!streaming && revealedRef.current >= text.length) return text
  return safeSlice(text, Math.min(revealed, text.length))
}
