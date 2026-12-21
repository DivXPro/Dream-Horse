import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import type { OcrEngine, OcrPage } from './types.js'

const DEFAULT_LANGS = ['zh-Hans', 'en-US']
const DEFAULT_TIMEOUT_MS = 60_000

type SpawnImpl = typeof spawn

/**
 * 识别单页:helper 从 stdin 读 PNG、向 stdout 写文本行。
 * 非零退出或超时(close 事件的 code 为 null)返回 null;进程错误向上抛出。
 */
function recognizePage(
  command: string,
  args: string[],
  timeoutMs: number,
  png: Buffer,
  spawnImpl: SpawnImpl,
  signal?: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (value: string | null) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error)
    }

    let child: ChildProcess
    try {
      child = spawnImpl(command, args, {
        timeout: timeoutMs,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(signal ? { signal, killSignal: 'SIGKILL' as const } : {}),
      })
    } catch (error) {
      fail(error)
      return
    }

    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string | Buffer) => {
      output += chunk.toString()
    })
    child.on('error', (error) => {
      if (!signal?.aborted) fail(error)
    })
    child.on('close', (code) => {
      finish(code === 0 ? output : null)
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(png)
  })
}

/**
 * 创建 macOS Vision 引擎:逐页拉起 `vision-ocr` helper。
 * helper 缺失(ENOENT)说明引擎不可用,整篇文档交给链上的下一个引擎。
 */
export function createVisionEngine(opts: {
  command: string
  langs?: string[]
  timeoutMs?: number
  spawnImpl?: SpawnImpl
}): OcrEngine {
  const spawnImpl = opts.spawnImpl ?? spawn
  const langs = opts.langs ?? DEFAULT_LANGS
  const args = ['--langs', langs.join(',')]
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    id: 'vision',
    async recognize(pages: OcrPage[], signal?: AbortSignal): Promise<(string | null)[]> {
      const results: (string | null)[] = []
      for (const page of pages) {
        signal?.throwIfAborted()
        results.push(await recognizePage(opts.command, args, timeoutMs, page.png, spawnImpl, signal))
      }
      signal?.throwIfAborted()
      return results
    },
  }
}
