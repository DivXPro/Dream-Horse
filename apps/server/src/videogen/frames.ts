import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { probeWithFfprobe } from './media.js'

/**
 * Last-frame extraction for 尾帧接力: the final frame of a finished roll video
 * becomes the next roll's first frame when the previous roll has a last frame.
 *
 * Uses the system ffmpeg via spawn (no new deps). Any failure — ffmpeg not on
 * PATH, corrupt bytes, zero-byte output — degrades to null; finalizing the
 * video itself never depends on this succeeding.
 */
export async function extractLastFrame(video: Buffer): Promise<Buffer | null> {
  const dir = await mkdtemp(join(tmpdir(), 'dreamloom-frame-'))
  const input = join(dir, 'in.mp4')
  const output = join(dir, 'last.jpg')
  try {
    await writeFile(input, video)
    const code = await new Promise<number | null>((resolve) => {
      const proc = spawn(
        'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-sseof', '-0.1', '-i', input, '-frames:v', '1', '-f', 'mjpeg', '-y', output],
        { stdio: 'ignore' },
      )
      proc.on('error', () => resolve(null)) // ENOENT — ffmpeg absent
      proc.on('close', (exitCode) => resolve(exitCode))
    })
    if (code !== 0) return null
    const frame = await readFile(output).catch(() => null)
    return frame && frame.length > 0 ? frame : null
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export type PreviewFrameExtractor = (video: Buffer, positions: number[]) => Promise<(Buffer | null)[]>

export const MAX_PREVIEW_FRAMES = 6

export function previewFramePositions(count: number): number[] {
  if (count === 1) return [0.5]
  return Array.from({ length: count }, (_, index) => (30 + index * (240 / (count - 1))) / 300)
}

export const extractPreviewFrames: PreviewFrameExtractor = async (video, positions) => {
  const dir = await mkdtemp(join(tmpdir(), 'dreamloom-preview-'))
  try {
    const input = join(dir, 'video')
    const output = join(dir, 'preview.jpg')
    await writeFile(input, video)
    const duration = (await probeWithFfprobe(input))?.durationSec
    if (!duration) return []
    const frames: (Buffer | null)[] = []
    for (const position of positions) {
      const code = await new Promise<number | null>((resolve) => {
        const proc = spawn('ffmpeg', [
          '-nostdin', '-loglevel', 'error', '-ss', String(duration * position),
          '-threads', '1', '-i', input, '-map', '0:v:0', '-frames:v', '1',
          '-vf', 'scale=384:216:force_original_aspect_ratio=decrease:force_divisible_by=2',
          '-threads', '1', '-q:v', '4', '-f', 'image2', '-update', '1', '-y', output,
        ], { stdio: 'ignore' })
        const timeout = setTimeout(() => proc.kill('SIGKILL'), 5000)
        proc.once('error', () => { clearTimeout(timeout); resolve(null) })
        proc.once('close', (exitCode) => { clearTimeout(timeout); resolve(exitCode) })
      })
      const frame = code === 0 ? await readFile(output).catch(() => null) : null
      frames.push(frame?.length ? frame : null)
      await rm(output, { force: true })
    }
    return frames
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
