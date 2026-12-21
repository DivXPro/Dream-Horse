import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { JsonToSseTransformStream } from 'ai'
import type { UIMessageChunk } from 'ai'

export async function deliverAgentStream(
  reply: ServerResponse, stream: ReadableStream<UIMessageChunk>, disconnected: AbortSignal, stopped?: AbortSignal,
) {
  return deliverAgentSse(reply, stream.pipeThrough(new JsonToSseTransformStream()), disconnected, stopped)
}

export async function deliverAgentSse(
  reply: ServerResponse, sse: ReadableStream<Uint8Array | string>, disconnected: AbortSignal, stopped?: AbortSignal,
) {
  const interrupt = stopped ? AbortSignal.any([disconnected, stopped]) : disconnected
  const connected = () => !disconnected.aborted && !reply.destroyed && !reply.writableEnded
  for await (const chunk of Readable.fromWeb(sse as Parameters<typeof Readable.fromWeb>[0])) {
    if (!connected() || reply.write(chunk)) continue
    try {
      await once(reply, 'drain', { signal: interrupt })
    } catch (error) {
      if (!interrupt.aborted) throw error
      if (stopped?.aborted && connected()) reply.destroy()
    }
  }
  if (connected()) reply.end()
}
