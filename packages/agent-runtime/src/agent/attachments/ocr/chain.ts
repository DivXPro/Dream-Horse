import { waitForOcrOperation } from './abort.js'
import { OcrEngineUnavailableError } from './types.js'
import type { OcrChainResult, OcrEngine, OcrPage } from './types.js'

/**
 * 按顺序运行 OCR 引擎,逐页回退:前一个引擎识别失败的页才交给下一个引擎。
 * 引擎抛错只记日志并跳过;调用方位于 agent 附件处理路径,不能因单个引擎缺失中断。
 */
export async function runOcrChain(
  engines: OcrEngine[],
  pages: OcrPage[],
  opts: { deadline?: number; signal?: AbortSignal } = {},
): Promise<OcrChainResult> {
  if (engines.length === 0) throw new OcrEngineUnavailableError('no OCR engine produced text')

  const texts = new Map<number, string>()
  let pending = pages

  for (const engine of engines) {
    if (pending.length === 0) break
    opts.signal?.throwIfAborted()
    if (opts.deadline !== undefined && Date.now() >= opts.deadline) break

    let results: (string | null)[]
    try {
      results = await waitForOcrOperation(engine.recognize(pending, opts.signal), opts.signal)
    } catch (error) {
      opts.signal?.throwIfAborted()
      console.error('[agent-ocr] engine failed', { engine: engine.id, error })
      continue
    }

    const next: OcrPage[] = []
    for (let index = 0; index < pending.length; index += 1) {
      const page = pending[index]!
      const text = results[index] ?? null
      if (text !== null) texts.set(page.pageNumber, text)
      else next.push(page)
    }
    pending = next
  }

  opts.signal?.throwIfAborted()
  if (texts.size === 0) throw new OcrEngineUnavailableError('no OCR engine produced text')

  return { texts, failedPages: pending.map((page) => page.pageNumber) }
}
