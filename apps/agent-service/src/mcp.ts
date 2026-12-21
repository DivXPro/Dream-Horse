import { randomUUID } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import type { Tool as McpTool } from '@modelcontextprotocol/sdk/types.js'
import { asSchema } from 'ai'
import type { Tool } from 'ai'
import { ScriptCommandError } from '@dreamloom/agent-runtime/agent/script-commands'

const toolError = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })

export async function handleMcp(request: Request, body: unknown, tools: Record<string, Tool>, signal: AbortSignal) {
  const server = new Server({ name: 'DreamHorse', version: '0.0.0' }, { capabilities: { tools: {} } })
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: await Promise.all(Object.entries(tools)
      .filter(([, tool]) => tool.execute)
      .map(async ([name, tool]) => {
        const inputSchema = await asSchema(tool.inputSchema).jsonSchema
        if (inputSchema.type !== 'object') throw new Error(`Tool ${name} requires an object input schema`)
        const metadata = tool.metadata as { impact?: string } | undefined
        return {
          name,
          ...(tool.description ? { description: tool.description } : {}),
          inputSchema: inputSchema as McpTool['inputSchema'],
          annotations: { readOnlyHint: metadata?.impact === 'read' },
        }
      })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async ({ params }, context) => {
    const tool = Object.hasOwn(tools, params.name) ? tools[params.name] : undefined
    if (!tool?.execute) throw new McpError(ErrorCode.InvalidParams, 'Unknown DreamHorse tool')
    const input = params.arguments ?? {}
    const validation = await asSchema(tool.inputSchema).validate?.(input)
    if (validation?.success === false) return toolError(validation.error.message)
    const abortSignal = AbortSignal.any([signal, context.signal])
    try {
      abortSignal.throwIfAborted()
      const output = await tool.execute(validation?.value ?? input, {
        toolCallId: randomUUID(),
        messages: [],
        abortSignal,
        context: undefined,
      })
      const result: Record<string, unknown> = output !== null && typeof output === 'object' && !Array.isArray(output)
        ? { ...output } : { result: output ?? null }
      const text = JSON.stringify(result)
      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: result,
        ...(result['error'] ? { isError: true } : {}),
      }
    } catch (error) {
      return toolError(error instanceof ScriptCommandError ? error.message : 'DreamHorse tool execution failed')
    }
  })

  await server.connect(transport)
  try {
    return await transport.handleRequest(request, { parsedBody: body })
  } finally {
    await server.close()
  }
}
