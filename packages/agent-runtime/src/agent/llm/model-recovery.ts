import { APICallError, InvalidResponseDataError, gateway, wrapLanguageModel } from 'ai'
import type { LanguageModel, LanguageModelMiddleware } from 'ai'
import { AGENT_MODEL_RETRY_KIND } from '../model-interruption.js'
import type { AgentModelInterruptionCode } from '../model-interruption.js'

type StreamCall = Parameters<NonNullable<LanguageModelMiddleware['wrapStream']>>[0]
type ModelStream = Awaited<ReturnType<StreamCall['doStream']>>['stream']
type ModelPart = ModelStream extends ReadableStream<infer Part> ? Part : never

export class AgentModelInterruption extends Error {
  constructor(readonly code: AgentModelInterruptionCode, cause?: unknown) {
    super(code === 'AGENT_MODEL_TIMEOUT' ? 'Agent model response timed out' : 'Agent model connection was interrupted', { cause })
    this.name = 'AgentModelInterruption'
  }
}

const retryableErrorCodes = new Set([
  'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
  'EAI_AGAIN', 'ENETDOWN', 'ENETUNREACH', 'ENOTFOUND', 'EHOSTDOWN', 'EHOSTUNREACH',
  'ERR_STREAM_PREMATURE_CLOSE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'overloaded_error', 'rate_limit_error', 'rate_limit_exceeded', 'server_error',
])
const fetchErrorMessages = new Set(['fetch failed', 'failed to fetch', 'load failed', 'terminated'])

function isRetryableModelFailure(error: unknown): boolean {
  const seen = new Set<object>()
  let failure = error
  while (failure && typeof failure === 'object' && !seen.has(failure)) {
    seen.add(failure)
    const { cause, code, isRetryable, name, statusCode, type } = failure as {
      cause?: unknown
      code?: unknown
      isRetryable?: unknown
      name?: unknown
      statusCode?: unknown
      type?: unknown
    }
    if (typeof isRetryable === 'boolean') return isRetryable
    const httpStatus = statusCode ?? code
    if (typeof httpStatus === 'number' || typeof httpStatus === 'string' && /^\d{3}$/.test(httpStatus)) {
      const status = Number(httpStatus)
      if (status >= 400 && status < 600) return status === 408 || status === 409 || status === 429 || status >= 500
    }
    if (typeof code === 'string' && retryableErrorCodes.has(code)) return true
    if (typeof type === 'string' && retryableErrorCodes.has(type)) return true
    if (name === 'AbortError' || name === 'NetworkError' || name === 'TimeoutError') return true
    if (failure instanceof TypeError && fetchErrorMessages.has(failure.message.toLowerCase())) return true
    if (InvalidResponseDataError.isInstance(failure) && failure.message === 'Response stream ended without a finish reason.') return true
    failure = cause
  }
  return false
}

function providerRetryDelayMs(error: unknown): number {
  const headers = APICallError.isInstance(error) ? error.responseHeaders : undefined
  if (!headers) return 0
  const milliseconds = Number(headers['retry-after-ms'])
  if (Number.isFinite(milliseconds) && milliseconds >= 0) return Math.min(milliseconds, 60_000)

  const retryAfter = headers['retry-after']
  if (!retryAfter) return 0
  const seconds = Number(retryAfter)
  const delay = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(retryAfter) - Date.now()
  return delay > 0 ? Math.min(delay, 60_000) : 0
}

async function untilAborted<Result>(operation: PromiseLike<Result>, signal: AbortSignal): Promise<Result> {
  let onAbort!: () => void
  try {
    return await new Promise<Result>((resolve, reject) => {
      onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      if (signal.aborted) onAbort()
      void Promise.resolve(operation).then(resolve, reject)
    })
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function waitForRetry(delayMs: number, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await untilAborted(new Promise<void>((resolve) => { timer = setTimeout(resolve, delayMs) }), signal)
  } finally {
    clearTimeout(timer)
  }
}

function hasOutput(part: ModelPart): boolean {
  switch (part.type) {
    case 'stream-start':
    case 'response-metadata':
    case 'raw':
    case 'text-start':
    case 'reasoning-start':
      return false
    case 'text-delta':
    case 'reasoning-delta':
    case 'tool-input-delta':
      return part.delta.length > 0
    default:
      return true
  }
}

export function withModelResponseRecovery(model: LanguageModel, idleMs: number, firstOutputMs = idleMs): LanguageModel {
  let backoffMs = 0
  let providerDelayMs = 0
  return wrapLanguageModel({
    model: typeof model === 'string' ? (globalThis.AI_SDK_DEFAULT_PROVIDER ?? gateway).languageModel(model) : model,
    middleware: {
      async wrapStream({ params, model }) {
        const timeout = new AgentModelInterruption('AGENT_MODEL_TIMEOUT')
        const controller = new AbortController()
        const parent = params.abortSignal
        const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal
        let timer: ReturnType<typeof setTimeout> | undefined
        let reader: ReadableStreamDefaultReader<ModelPart> | undefined
        const refresh = (timeoutMs: number) => {
          clearTimeout(timer)
          timer = setTimeout(() => controller.abort(timeout), timeoutMs)
        }
        const cleanup = (reason?: unknown) => {
          clearTimeout(timer)
          void reader?.cancel(reason).catch(() => {})
        }
        const recoverable = (error: unknown) => {
          if (parent?.aborted) return
          if (controller.signal.reason === timeout) return timeout
          if (error instanceof AgentModelInterruption) return error
          if (isRetryableModelFailure(error)) return new AgentModelInterruption('AGENT_MODEL_CONNECTION_INTERRUPTED', error)
        }
        const endAttempt = (output: ReadableStreamDefaultController<ModelPart>, error: AgentModelInterruption) => {
          backoffMs = Math.min(10_000, Math.max(1_000, backoffMs * 2))
          providerDelayMs = providerRetryDelayMs(error.cause)
          output.enqueue({ type: 'custom', kind: AGENT_MODEL_RETRY_KIND })
          output.enqueue({ type: 'error', error })
          output.close()
        }

        try {
          const retryDelayMs = Math.max(backoffMs, providerDelayMs)
          if (retryDelayMs) await waitForRetry(retryDelayMs, signal)
          signal.throwIfAborted()
          refresh(firstOutputMs)
          const pending = Promise.resolve(model.doStream({ ...params, abortSignal: signal }))
          void pending.then(({ stream }) => {
            if (signal.aborted) void stream.cancel(signal.reason).catch(() => {})
          }, () => {})
          const response = await untilAborted(pending, signal)
          const source = response.stream.getReader()
          reader = source

          const pendingToolParts: ModelPart[] = []

          return {
            ...response,
            stream: new ReadableStream<ModelPart>({
              async pull(output) {
                try {
                  for (;;) {
                    const part = await untilAborted(source.read(), signal)
                    signal.throwIfAborted()
                    if (part.done) throw new AgentModelInterruption('AGENT_MODEL_CONNECTION_INTERRUPTED')
                    if (part.value.type === 'error') throw part.value.error
                    if (part.value.type === 'finish') {
                      backoffMs = 0
                      providerDelayMs = 0
                      for (const buffered of pendingToolParts) output.enqueue(buffered)
                      output.enqueue(part.value)
                      cleanup()
                      output.close()
                      return
                    }
                    if (hasOutput(part.value)) refresh(idleMs)
                    if (pendingToolParts.length || part.value.type.startsWith('tool-')) {
                      pendingToolParts.push(part.value)
                      continue
                    }
                    output.enqueue(part.value)
                    return
                  }
                } catch (error) {
                  cleanup(error)
                  const interruption = recoverable(error)
                  if (interruption) endAttempt(output, interruption)
                  else output.error(error)
                }
              },
              cancel: cleanup,
            }),
          }
        } catch (error) {
          cleanup(error)
          const interruption = recoverable(error)
          if (!interruption) throw error
          return { stream: new ReadableStream<ModelPart>({ start: (output) => endAttempt(output, interruption) }) }
        }
      },
    },
  })
}
