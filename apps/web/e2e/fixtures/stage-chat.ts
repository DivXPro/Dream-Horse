import { once } from 'node:events'
import { createServer } from 'node:http'

type ToolMessage = { role: 'tool'; tool_call_id: string; content: string }
type ChatRequest = {
  model: string
  stream?: boolean
  tools?: { function: { name: string } }[]
  messages: (ToolMessage | { role: 'user' | 'system' | 'assistant'; content: unknown })[]
}

export function lastToolMessage(chat: ChatRequest) {
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const message = chat.messages[i]
    if (message?.role === 'tool') return message
  }
}

export function toolCall(name: string, input: object, id = name) {
  return { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }
}

type Reply = ReturnType<typeof toolCall> | { content: string }

export async function startModel(nextReply: (chat: ChatRequest) => Reply) {
  const failures: unknown[] = []
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const chat = JSON.parse(Buffer.concat(chunks).toString()) as ChatRequest
      const metadata = { id: 'web-stage-copy', created: 1, model: chat.model }
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      if (!chat.stream) {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          ...metadata, object: 'chat.completion', usage,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Rainy dock' } }],
        }))
        return
      }
      const reply = nextReply(chat)
      const finishReason = 'tool_calls' in reply ? 'tool_calls' : 'stop'
      const event = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
        ...metadata, object: 'chat.completion.chunk', usage, choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`
      response.writeHead(200, { 'content-type': 'text/event-stream' }).end(
        event({ role: 'assistant', ...reply }, null) + event({}, finishReason) + 'data: [DONE]\n\n',
      )
    } catch (error) {
      failures.push(error)
      response.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: String(error) } }))
    }
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The scripted model did not open a TCP port')
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`, failures,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    }),
  }
}
