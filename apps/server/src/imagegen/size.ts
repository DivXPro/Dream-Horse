/**
 * Pure size-mapping helpers. The internal request carries canonical pixel
 * dimensions; each provider speaks its own size vocabulary (arbitrary WxH,
 * enum aspect ratios, or tiered '1K/2K/4K' presets), so adapters map through
 * these helpers and never hardcode clamps.
 */

export type Size = { width: number; height: number }
export type Ratio = { w: number; h: number }

/** gpt-image-1.x fixed sizes (2.x accepts arbitrary sizes instead). */
export const OPENAI_1X_SIZES: Size[] = [
  { width: 1024, height: 1024 },
  { width: 1536, height: 1024 },
  { width: 1024, height: 1536 },
]

/** Gemini/Nano Banana aspect ratios (Interactions API). */
export const GOOGLE_RATIOS: Ratio[] = [
  { w: 1, h: 1 },
  { w: 3, h: 2 },
  { w: 2, h: 3 },
  { w: 3, h: 4 },
  { w: 4, h: 3 },
  { w: 4, h: 5 },
  { w: 5, h: 4 },
  { w: 9, h: 16 },
  { w: 16, h: 9 },
  { w: 21, h: 9 },
]

/** Kling Image 3.0 Omni aspect ratios. */
export const KLING_RATIOS: Ratio[] = [
  { w: 16, h: 9 },
  { w: 9, h: 16 },
  { w: 1, h: 1 },
  { w: 4, h: 3 },
  { w: 3, h: 4 },
  { w: 3, h: 2 },
  { w: 2, h: 3 },
  { w: 21, h: 9 },
]

/** MiniMax image-01 aspect_ratio enum. */
export const MINIMAX_RATIOS: Ratio[] = [
  { w: 1, h: 1 },
  { w: 16, h: 9 },
  { w: 4, h: 3 },
  { w: 3, h: 2 },
  { w: 2, h: 3 },
  { w: 3, h: 4 },
  { w: 9, h: 16 },
  { w: 21, h: 9 },
]

/** Nearest ratio by log-ratio distance (tie: first in list). */
export function nearestRatio(size: Size, ratios: Ratio[]): Ratio {
  const target = Math.log(size.width / size.height)
  let best = ratios[0]!
  let bestDist = Infinity
  for (const r of ratios) {
    const d = Math.abs(Math.log(r.w / r.h) - target)
    if (d < bestDist) {
      best = r
      bestDist = d
    }
  }
  return best
}

/** Nearest exact size among fixed options, by log-ratio distance. */
export function nearestSize(size: Size, options: Size[]): Size {
  const ratio = nearestRatio(size, options.map((o) => ({ w: o.width, h: o.height })))
  return options.find((o) => o.width === ratio.w && o.height === ratio.h) ?? options[0]!
}

export function roundToMultiple(n: number, m: number): number {
  return Math.max(m, Math.round(n / m) * m)
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

/**
 * Clamp a size into a provider's allowed [minRatio, maxRatio] aspect window
 * while keeping the larger dimension — i.e. adjust only the side needed to
 * pull the ratio back into range.
 */
export function fitWithinRatio(size: Size, minRatio: number, maxRatio: number): Size {
  const ratio = size.width / size.height
  if (ratio < minRatio) return { width: Math.round(size.height * minRatio), height: size.height }
  if (ratio > maxRatio) return { width: size.width, height: Math.round(size.width / maxRatio) }
  return { width: size.width, height: size.height }
}

/** Clamp both dims into [lo, hi] preserving aspect ratio (fit inside). */
export function clampDimensions(size: Size, lo: number, hi: number): Size {
  const { width, height } = size
  const shrink = Math.min(1, hi / Math.max(width, height))
  let w = Math.round(width * shrink)
  let h = Math.round(height * shrink)
  // Grow the shorter side up to the lower bound without exceeding hi.
  const grow = Math.max(lo / Math.min(w, h), 1)
  if (grow > 1 && Math.max(w * grow, h * grow) <= hi) {
    w = Math.round(w * grow)
    h = Math.round(h * grow)
  }
  return { width: clamp(w, lo, hi), height: clamp(h, lo, hi) }
}

export function formatRatio(r: Ratio): string {
  return `${r.w}:${r.h}`
}
