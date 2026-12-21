import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import type { OcrEngine, OcrPage } from './types.js'

/** 已定位的 tesseract 安装:可执行文件,以及可选的 tessdata / 动态库目录。 */
export type TesseractInstall = { bin: string; tessdataDir?: string; libDir?: string }

const DEFAULT_TIMEOUT_MS = 30_000
const LANGUAGES_TIMEOUT_MS = 10_000

/** 判断安装目标是否为 Windows 布局(显式平台,或 exe/反斜杠路径)。 */
function isWindowsInstall(install: TesseractInstall, platform: NodeJS.Platform): boolean {
  return platform === 'win32' || /\.exe$/i.test(install.bin) || install.bin.includes('\\')
}

/**
 * 为子进程构造环境变量:tessdata 用 `TESSDATA_PREFIX` 指路;
 * Windows 把库目录前插到 PATH,macOS/Linux 用同名动态库变量。
 * `platform` 显式传入(默认当前平台),测试可跨宿主断言两种布局。
 */
export function tesseractEnv(
  install: TesseractInstall,
  base: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  if (install.tessdataDir) env['TESSDATA_PREFIX'] = install.tessdataDir
  if (install.libDir) {
    if (isWindowsInstall(install, platform)) {
      env['PATH'] = [install.libDir, env['PATH']].filter(Boolean).join(';')
    } else if (platform === 'darwin') {
      env['DYLD_LIBRARY_PATH'] = install.libDir
    } else {
      env['LD_LIBRARY_PATH'] = install.libDir
    }
  }
  return env
}

/**
 * 读取已安装语言包;执行失败、超时(默认 10s,超时即 kill)或输出无法解析
 * 都返回空数组,避免一个卡住的二进制阻塞引擎选择。
 */
export async function tesseractLanguages(
  command: string,
  timeoutMs: number = LANGUAGES_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<string[]> {
  signal?.throwIfAborted()
  return new Promise((resolve) => {
    let settled = false
    const finish = (langs: string[]) => {
      if (settled) return
      settled = true
      resolve(langs)
    }

    try {
      const child = spawn(command, ['--list-langs'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: timeoutMs,
        windowsHide: true,
        ...(signal ? { signal, killSignal: 'SIGKILL' as const } : {}),
      })
      let output = ''
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        output += chunk
      })
      child.on('error', () => finish([]))
      child.on('close', (code) => {
        if (code !== 0) return finish([])
        const lines = output.split(/\r?\n/).map((line) => line.trim())
        const header = lines.findIndex((line) => line.includes('List of available languages'))
        if (header < 0) return finish([])
        finish(lines.slice(header + 1).filter(Boolean))
      })
    } catch {
      finish([])
    }
  })
}

type SpawnImpl = typeof spawn

/** 识别单页:成功(含空白页)返回文本,失败/超时/非零退出返回 null;ENOENT 向上抛出。 */
function recognizePage(
  bin: string,
  args: string[],
  options: { timeout: number; env: NodeJS.ProcessEnv; signal: AbortSignal | undefined },
  png: Buffer,
  spawnImpl: SpawnImpl,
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
      child = spawnImpl(bin, args, {
        timeout: options.timeout,
        env: options.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(options.signal ? { signal: options.signal, killSignal: 'SIGKILL' as const } : {}),
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(error)
      else finish(null)
      return
    }

    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string | Buffer) => {
      output += chunk.toString()
    })
    child.on('error', (error) => {
      if (options.signal?.aborted) return
      // 可执行文件不存在属于引擎级故障,整篇文档交给链上的下一个引擎。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(error)
      else finish(null)
    })
    child.on('close', (code) => {
      finish(code === 0 ? output : null)
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(png)
  })
}

/**
 * 创建 tesseract 引擎:逐页把 PNG 写入 stdin,从 stdout 读取识别文本。
 * 页与页串行执行,避免同时拉起多个 tesseract 进程。
 */
export function createTesseractEngine(opts: {
  install: TesseractInstall
  lang: string
  timeoutMs?: number
  spawnImpl?: SpawnImpl
}): OcrEngine {
  const spawnImpl = opts.spawnImpl ?? spawn
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    id: 'tesseract',
    async recognize(pages: OcrPage[], signal?: AbortSignal): Promise<(string | null)[]> {
      const results: (string | null)[] = []
      for (const page of pages) {
        signal?.throwIfAborted()
        results.push(
          await recognizePage(
            opts.install.bin,
            ['stdin', 'stdout', '-l', opts.lang],
            { timeout, env: tesseractEnv(opts.install, process.env), signal },
            page.png,
            spawnImpl,
          ),
        )
      }
      signal?.throwIfAborted()
      return results
    },
  }
}
