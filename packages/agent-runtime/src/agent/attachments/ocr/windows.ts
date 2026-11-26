import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OcrEngine, OcrPage } from './types.js'

/** PowerShell 启动开销明显,整份文档只拉一次进程,超时按整批计算。 */
const DEFAULT_TIMEOUT_MS = 120_000
const POWERSHELL = 'powershell.exe'

type SpawnImpl = typeof spawn

type ScriptRun = { code: number | null; stdout: string }

/** 拉起脚本跑完整个目录;ENOENT(找不到 powershell)向上抛出,其余错误按整批失败处理。 */
function runScript(
  script: string,
  dir: string,
  lang: string | undefined,
  timeoutMs: number,
  spawnImpl: SpawnImpl,
  signal?: AbortSignal,
): Promise<ScriptRun> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (value: ScriptRun) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error)
    }

    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-Dir',
      dir,
      ...(lang ? ['-Lang', lang] : []),
    ]

    let child: ChildProcess
    try {
      child = spawnImpl(POWERSHELL, args, {
        timeout: timeoutMs,
        stdio: ['ignore', 'pipe', 'pipe'],
        // 桌面宿主是 GUI 进程:不隐藏控制台会闪出 PowerShell 窗口。
        windowsHide: true,
        ...(signal ? { signal, killSignal: 'SIGKILL' as const } : {}),
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(error)
      else finish({ code: null, stdout: '' })
      return
    }

    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string | Buffer) => {
      output += chunk.toString()
    })
    child.on('error', (error) => {
      if (signal?.aborted) return
      // 可执行文件不存在属于引擎级故障,整篇文档交给链上的下一个引擎。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(error)
      else finish({ code: null, stdout: '' })
    })
    child.on('close', (code) => {
      finish({ code, stdout: output })
    })
  })
}

/** stdout 每页以 `\f` 结尾;去掉末尾空段,其余按原样保留(空字符串代表空白页)。 */
function splitPages(stdout: string): string[] {
  const segments = stdout.split('\f')
  if (segments.length > 0 && segments[segments.length - 1] === '') segments.pop()
  return segments
}

/**
 * 创建 Windows 系统 OCR 引擎:页面 PNG 写入临时目录,
 * 交由 `windows-ocr.ps1` 用 Windows.Media.Ocr 一次识别整批。
 * 非零退出(含无可用语言包 exit 3)、超时或页数对不上时整批返回 null;
 * powershell 无法启动(ENOENT)则整篇文档失败。
 */
export function createWindowsOcrEngine(opts: {
  script: string
  lang?: string
  timeoutMs?: number
  spawnImpl?: SpawnImpl
  tmpRoot?: string
}): OcrEngine {
  const spawnImpl = opts.spawnImpl ?? spawn
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    id: 'windows',
    async recognize(pages: OcrPage[], signal?: AbortSignal): Promise<(string | null)[]> {
      signal?.throwIfAborted()
      if (pages.length === 0) return []

      const dir = await mkdtemp(join(opts.tmpRoot ?? tmpdir(), 'dreamloom-ocr-'))
      try {
        // 文件名零填充,配合脚本里的 Sort-Object 保证页序与输入一致。
        await Promise.all(
          pages.map((page, index) =>
            writeFile(join(dir, `${String(index + 1).padStart(4, '0')}.png`), page.png),
          ),
        )

        signal?.throwIfAborted()
        const run = await runScript(opts.script, dir, opts.lang, timeoutMs, spawnImpl, signal)
        signal?.throwIfAborted()
        if (run.code !== 0) return pages.map(() => null)

        const texts = splitPages(run.stdout)
        if (texts.length !== pages.length) return pages.map(() => null)
        return texts
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}
