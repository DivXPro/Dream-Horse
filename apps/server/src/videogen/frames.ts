import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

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
