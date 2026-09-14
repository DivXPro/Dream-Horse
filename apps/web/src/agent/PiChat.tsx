import { useEffect, useMemo, useState } from 'react'
import { MessageSquarePlus, Sparkles, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button.js'
import { useAppRuntime } from '../runtime.js'
import { listAgentProviders } from './api.js'
import { useAgentSessions } from './sessions.js'
import { ChatPanel } from './ChatPanel.js'

/**
 * The global PI chat: a floating bubble (bottom-right) that expands into a
 * chat panel above every view. Mounted once in AppShell.
 */
export function PiChat() {
  const runtime = useAppRuntime()
  const [open, setOpen] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const agent = runtime.agent
  const sessions = useAgentSessions(
    useMemo(
      () =>
        agent ?? {
          baseUrl: '/api',
          workspaceId: 'workspace_dreamloom',
          fetchFn: fetch,
        },
      [agent],
    ),
  )

  useEffect(() => {
    if (!open || !agent) return
    let cancelled = false
    listAgentProviders(agent)
      .then(({ providers }) => {
        if (!cancelled) setConfigured(providers.length > 0)
      })
      .catch(() => {
        if (!cancelled) setConfigured(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, agent])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      {open && (
        <div
          data-testid="pi-panel"
          className="fixed bottom-20 right-4 z-50 flex h-[60vh] w-[400px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xl"
        >
          <header className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Sparkles className="size-4 text-primary" />
            <span className="text-sm font-medium">PI</span>
            <div className="ml-auto flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="新会话" onClick={() => void sessions.createNew()}>
                <MessageSquarePlus className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="删除当前会话"
                disabled={!sessions.activeId}
                onClick={() => sessions.activeId && void sessions.remove(sessions.activeId)}
              >
                <Trash2 className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label="关闭" onClick={() => setOpen(false)}>
                <X className="size-4" />
              </Button>
            </div>
          </header>
          {configured === false ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
              <p className="font-medium text-foreground">未配置模型</p>
              <p>在服务端的 .env 中设置 MINIMAX_API_KEY 或 ANTHROPIC_API_KEY 后重启服务，PI 即可使用。</p>
            </div>
          ) : configured === true && agent ? (
            <ChatPanel
              key={sessions.activeId ?? 'new'}
              agent={agent}
              sessionId={sessions.activeId}
              ensureSession={sessions.createNew}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">加载中…</div>
          )}
        </div>
      )}
      <button
        type="button"
        aria-label="PI"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'fixed bottom-4 right-4 z-50 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105',
          open && 'scale-95',
        )}
      >
        <Sparkles className="size-5" />
      </button>
    </>
  )
}
