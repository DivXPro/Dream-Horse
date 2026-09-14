import type { AgentClientConfig } from './api.js'

/** Placeholder — Task 9 implements the real useChat panel. */
export function ChatPanel(_props: {
  agent: AgentClientConfig
  sessionId: string | null
  ensureSession: () => Promise<{ id: string }>
}) {
  return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">开始和 PI 对话吧</div>
}
