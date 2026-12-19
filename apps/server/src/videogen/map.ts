import type { VideoGenResolution } from './types.js'

/**
 * Pure mapping helpers for video generation. The internal request carries
 * canonical values (aspect-ratio string, seconds, '480p'..'4k'); each
 * provider speaks its own vocabulary (std/pro modes, 480P/768P/2K tiers,
 * discrete durationSeconds), so adapters map through these helpers.
 */

/** Clamp duration (seconds) into a provider's inclusive range. */
export function clampDuration(sec: number, range: [number, number]): number {
  return Math.min(range[1], Math.max(range[0], Math.round(sec)))
}

/**
 * Snap a duration to the nearest of a discrete set (e.g. Veo's 4/6/8).
 * Ties go to the higher option.
 */
export function nearestDuration(sec: number, options: number[]): number {
  let best = options[0]!
  let bestDist = Infinity
  for (const o of options) {
    const d = Math.abs(o - sec)
    if (d <= bestDist) {
      best = o
      bestDist = d
    }
  }
  return best
}

function ratioDistance(a: string, b: string): number {
  const parse = (r: string) => {
    const [w, h] = r.split(':').map(Number)
    return Math.log((w ?? 1) / (h ?? 1))
  }
  return Math.abs(parse(a) - parse(b))
}

/** Nearest aspect-ratio string among a provider's allowed set. */
export function nearestAspectRatio(ratio: string, allowed: string[]): string {
  let best = allowed[0]!
  let bestDist = Infinity
  for (const r of allowed) {
    const d = ratioDistance(ratio, r)
    if (d < bestDist) {
      best = r
      bestDist = d
    }
  }
  return best
}

/** Kling 4.0 accepts 720p/1080p only; 480p snaps up, 4k snaps down. */
export const KLING_VIDEO_RESOLUTIONS: Record<string, '720p' | '1080p'> = {
  '480p': '720p',
  '720p': '720p',
  '1080p': '1080p',
  '4k': '1080p',
}

/** Seedance 2.5 accepts 480p/720p/1080p/4k. */
export const SEEDANCE_RESOLUTIONS: Record<string, '480p' | '720p' | '1080p' | '4k'> = {
  '480p': '480p',
  '720p': '720p',
  '1080p': '1080p',
  '4k': '4k',
}

/** Seedance 2.6 accepts 720p/1080p/4k (no 480p). */
export const SEEDANCE_26_RESOLUTIONS: Record<string, '720p' | '1080p' | '4k'> = {
  '480p': '720p',
  '720p': '720p',
  '1080p': '1080p',
  '4k': '4k',
}

/** Seedance 2.5 draft tasks are fixed at 480p. */
export const SEEDANCE_DRAFT_RESOLUTIONS: Record<string, '480p'> = {
  '480p': '480p',
  '720p': '480p',
  '1080p': '480p',
  '4k': '480p',
}

/** Kling 4.5 Preview accepts 480p (draft) and 1080p. */
export const KLING_45_RESOLUTIONS: Record<string, '480p' | '1080p'> = {
  '480p': '480p',
  '720p': '1080p',
  '768p': '1080p',
  '1080p': '1080p',
  '2k': '1080p',
  '4k': '1080p',
}

/** HappyWan accepts 480P/720P/1080P/4K. */
export const HAPPYWAN_RESOLUTIONS: Record<string, '480P' | '720P' | '1080P' | '4K'> = {
  '480p': '480P',
  '720p': '720P',
  '768p': '720P',
  '1080p': '1080P',
  '2k': '1080P',
  '4k': '4K',
}

/** PixVerse V7 accepts 480p/720p/1080p/2k. */
export const PIXVERSE_RESOLUTIONS: Record<string, '480p' | '720p' | '1080p' | '2k'> = {
  '480p': '480p',
  '720p': '720p',
  '768p': '720p',
  '1080p': '1080p',
  '2k': '2k',
  '4k': '2k',
}

/** MiniMax H3 tiers, including resolution aliases used by older jobs. */
export const MINIMAX_VIDEO_RESOLUTIONS: Record<string, '480P' | '768P' | '2K'> = {
  '480p': '480P',
  '720p': '768P',
  '768p': '768P',
  '1080p': '2K',
  '2k': '2K',
  '4k': '2K',
}

export function mapResolution(
  resolution: VideoGenResolution,
  table: Record<string, string>,
): string {
  return table[resolution] ?? resolution
}
