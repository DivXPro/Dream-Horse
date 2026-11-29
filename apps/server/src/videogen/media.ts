import { spawn } from 'node:child_process'
import { imageSize } from 'image-size'
import type { VideoGenMediaConstraint } from './types.js'

export type VideoGenMediaMetadata = {
  width?: number
  height?: number
  durationSec?: number
  frameRate?: number
}

export type VideoGenMediaProbe = (input: {
  data: Buffer
  mimeType: string
  kind: 'image' | 'video' | 'audio'
}) => Promise<VideoGenMediaMetadata | null>

type FFProbeOutput = {
  format?: { duration?: string }
  streams?: {
    codec_type?: string
    width?: number
    height?: number
    duration?: string
    avg_frame_rate?: string
    r_frame_rate?: string
  }[]
}

function parseRate(value: string | undefined): number | undefined {
  if (!value) return undefined
  const [numerator, denominator = '1'] = value.split('/')
  const rate = Number(numerator) / Number(denominator)
  return Number.isFinite(rate) && rate > 0 ? rate : undefined
}

function parseDuration(value: string | undefined): number | undefined {
  if (!value) return undefined
  const duration = Number(value)
  return Number.isFinite(duration) && duration > 0 ? duration : undefined
}

export function probeWithFfprobe(input: Buffer | string): Promise<VideoGenMediaMetadata | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type,width,height,duration,avg_frame_rate,r_frame_rate',
        '-of',
        'json',
        typeof input === 'string' ? input : 'pipe:0',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    )
    const chunks: Buffer[] = []
    let settled = false
    const finish = (value: VideoGenMediaMetadata | null) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve(value)
    }
    const timeout = setTimeout(() => {
      proc.kill()
      finish(null)
    }, 5_000)
    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    proc.stdin.on('error', () => finish(null))
    proc.on('error', () => finish(null))
    proc.on('close', (code) => {
      if (code !== 0) return finish(null)
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as FFProbeOutput
        const stream =
          parsed.streams?.find((entry) => entry.width !== undefined && entry.height !== undefined) ??
          parsed.streams?.[0]
        finish({
          ...(stream?.width !== undefined ? { width: stream.width } : {}),
          ...(stream?.height !== undefined ? { height: stream.height } : {}),
          ...durationMetadata(stream?.duration, parsed.format?.duration, typeof input === 'string'),
          ...(parseRate(stream?.avg_frame_rate) ?? parseRate(stream?.r_frame_rate)
            ? { frameRate: parseRate(stream?.avg_frame_rate) ?? parseRate(stream?.r_frame_rate)! }
            : {}),
        })
      } catch {
        finish(null)
      }
    })
    proc.stdin.end(typeof input === 'string' ? undefined : input)
  })
}

function durationMetadata(stream: string | undefined, format: string | undefined, preferStream: boolean) {
  const durationSec = preferStream
    ? parseDuration(stream) ?? parseDuration(format)
    : parseDuration(format) ?? parseDuration(stream)
  return durationSec === undefined ? {} : { durationSec }
}

/**
 * Metadata used by capability checks. Images are decoded in-process; audio and
 * video use the system ffprobe that the last-frame pipeline already depends on.
 * A missing/broken probe returns null and the caller decides whether the
 * provider's constraint requires inspectable metadata.
 */
export const probeMediaMetadata: VideoGenMediaProbe = async ({ data, kind }) => {
  if (kind === 'image') {
    try {
      const size = imageSize(new Uint8Array(data))
      if (size.width !== undefined && size.height !== undefined) {
        return { width: size.width, height: size.height }
      }
    } catch {
      // Fall through to ffprobe for formats image-size cannot decode (HEIC).
    }
    return probeWithFfprobe(data)
  }
  return probeWithFfprobe(data)
}

function rangeLabel(min: number | undefined, max: number | undefined, unit: string): string {
  if (min !== undefined && max !== undefined) return `${min}..${max}${unit}`
  if (min !== undefined) return `at least ${min}${unit}`
  return `at most ${max}${unit}`
}

/** Returns a human-readable violation, or null when the metadata satisfies it. */
export function mediaConstraintViolation(
  metadata: VideoGenMediaMetadata | null,
  constraint: VideoGenMediaConstraint,
): string | null {
  if (metadata === null) return 'media metadata could not be inspected'
  const { width, height, durationSec, frameRate } = metadata
  if (constraint.minWidth !== undefined || constraint.maxWidth !== undefined) {
    if (width === undefined) return 'image/video width could not be inspected'
    if (
      (constraint.minWidth !== undefined && width < constraint.minWidth) ||
      (constraint.maxWidth !== undefined && width > constraint.maxWidth)
    ) {
      return `width ${width}px is outside ${rangeLabel(constraint.minWidth, constraint.maxWidth, 'px')}`
    }
  }
  if (constraint.minHeight !== undefined || constraint.maxHeight !== undefined) {
    if (height === undefined) return 'image/video height could not be inspected'
    if (
      (constraint.minHeight !== undefined && height < constraint.minHeight) ||
      (constraint.maxHeight !== undefined && height > constraint.maxHeight)
    ) {
      return `height ${height}px is outside ${rangeLabel(constraint.minHeight, constraint.maxHeight, 'px')}`
    }
  }
  if (width !== undefined && height !== undefined && height > 0) {
    const ratio = width / height
    if (
      (constraint.minAspectRatio !== undefined && ratio < constraint.minAspectRatio) ||
      (constraint.maxAspectRatio !== undefined && ratio > constraint.maxAspectRatio)
    ) {
      return `aspect ratio ${ratio.toFixed(3)} is outside ${constraint.minAspectRatio ?? 0}..${constraint.maxAspectRatio ?? '∞'}`
    }
    const pixels = width * height
    if (
      (constraint.minPixels !== undefined && pixels < constraint.minPixels) ||
      (constraint.maxPixels !== undefined && pixels > constraint.maxPixels)
    ) {
      return `pixel count ${pixels} is outside ${constraint.minPixels ?? 0}..${constraint.maxPixels ?? '∞'}`
    }
  } else if (
    constraint.minAspectRatio !== undefined ||
    constraint.maxAspectRatio !== undefined ||
    constraint.minPixels !== undefined ||
    constraint.maxPixels !== undefined
  ) {
    return 'image/video dimensions could not be inspected'
  }
  if (constraint.minDurationSec !== undefined || constraint.maxDurationSec !== undefined) {
    if (durationSec === undefined) return 'duration could not be inspected'
    if (
      (constraint.minDurationSec !== undefined && durationSec < constraint.minDurationSec) ||
      (constraint.maxDurationSec !== undefined && durationSec > constraint.maxDurationSec)
    ) {
      return `duration ${durationSec}s is outside ${rangeLabel(constraint.minDurationSec, constraint.maxDurationSec, 's')}`
    }
  }
  if (constraint.minFrameRate !== undefined || constraint.maxFrameRate !== undefined) {
    if (frameRate === undefined) return 'frame rate could not be inspected'
    if (
      (constraint.minFrameRate !== undefined && frameRate < constraint.minFrameRate) ||
      (constraint.maxFrameRate !== undefined && frameRate > constraint.maxFrameRate)
    ) {
      return `frame rate ${frameRate.toFixed(2)}fps is outside ${rangeLabel(constraint.minFrameRate, constraint.maxFrameRate, 'fps')}`
    }
  }
  return null
}
