import { once } from 'node:events'
import { createServer, get, type ServerResponse } from 'node:http'
import { expect, test } from 'vitest'
import { deliverAgentSse } from '../src/sse.js'

test('stopping a turn releases a blocked HTTP response even when the reader stays connected', async () => {
  const stopped = new AbortController()
  const disconnected = new AbortController()
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener')
  const accepted = once(server, 'request')
  const ignoreExpectedReset = () => {}
  const request = get('http://127.0.0.1:' + address.port, response => {
    response.on('error', ignoreExpectedReset)
    response.pause()
  })
  request.on('error', ignoreExpectedReset)
  try {
    const reply: ServerResponse = (await accepted)[1]
    reply.once('close', () => disconnected.abort())
    const chunk = new Uint8Array(1024 * 1024)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 64; index += 1) controller.enqueue(chunk)
        controller.close()
      },
    })
    const delivery = deliverAgentSse(reply, stream, disconnected.signal, stopped.signal)
    await expect.poll(() => reply.writableNeedDrain, { timeout: 10_000 }).toBe(true)
    expect(disconnected.signal.aborted).toBe(false)
    stopped.abort()
    await delivery
    expect(reply.destroyed).toBe(true)
  } finally {
    request.destroy()
    server.closeAllConnections()
    server.close()
  }
}, 15_000)
