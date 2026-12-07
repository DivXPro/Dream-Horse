import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { JsonToSseTransformStream } from 'ai'
import type { UIMessageChunk } from 'ai'

export async function deliverAgentStream(reply: ServerResponse, stream: ReadableStream<UIMessageChunk>, disconnected: AbortSignal) {
  const sse = stream.pipeThrough(new JsonToSseTransformStream())
  const connected = () => !disconnected.aborted && !reply.destroyed && !reply.writableEnded
  for await (const chunk of Readable.fromWeb(sse as Parameters<typeof Readable.fromWeb>[0])) {
    if (!connected() || reply.write(chunk)) continue
    try {
      await once(reply, 'drain', { signal: disconnected })
    } catch (error) {
      if (connected()) throw error
    }
  }
  if (connected()) reply.end()
}
