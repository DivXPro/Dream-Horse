import type { FastifyInstance } from 'fastify'
import type { EntitiesChangedEvent } from '../realtime/event-bus.js'
import { requireTenant } from '../tenancy.js'

/** 反向代理/浏览器空闲断连常见阈值为 30-60s,心跳压到 25s 以内保活。 */
const HEARTBEAT_MS = 25_000

export function eventRoutes(app: FastifyInstance) {
  // GET /api/workspaces/:workspaceId/events
  // 实体/资产变更的 SSE 广播:路由层写操作 publish 到 app.events,这里扇出。
  // 协议:每条事件一行 `data: <json>\n\n`,json 为 EntitiesChangedEvent;
  // 注释行(: ping)仅作心跳,EventSource 不会派发。
  app.get('/api/workspaces/:workspaceId/events', (request, reply) => {
    const tenant = requireTenant(request)
    reply.hijack()
    const raw = reply.raw
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    raw.write(': connected\n\n')

    const send = (event: EntitiesChangedEvent) => {
      raw.write(`data: ${JSON.stringify(event)}\n\n`)
    }
    const unsubscribe = app.events.subscribe(tenant.workspaceId, send)
    const heartbeat = setInterval(() => raw.write(': ping\n\n'), HEARTBEAT_MS)

    request.raw.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
  })
}
