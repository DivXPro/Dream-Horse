import { useEffect, useMemo, useState } from 'react'
import { Check, History, MessageSquarePlus, Sparkles, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu.js'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { listAgentProviders } from './api.js'
import type { AgentSessionDto } from './api.js'
import { buildAgentContext } from './context.js'
import { useAgentSessions } from './sessions.js'
import { ChatPanel } from './ChatPanel.js'

/** spec §6.2: 顶栏「PI + 会话切换下拉 + 新会话」里的时间标注。 */
function formatSessionTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * The global PI chat: a floating bubble (bottom-right) that expands into a
 * chat panel above every view. Mounted once in AppShell.
 */
export function PiChat() {
  const runtime = useAppRuntime()
  const { route } = useHashRoute()
  const [open, setOpen] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const agent = runtime.agent
  // 用户当前操作状态(编辑哪个剧本/场景、哪个视图),随每次 chat 请求作为
  // 背景提示提交,让 agent 无需反问「哪一集」。
  const contextText = useMemo(() => buildAgentContext(runtime, route), [runtime, route])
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
          className="fixed bottom-4 right-4 z-50 flex h-[60vh] w-[400px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xl"
        >
          <header className="flex items-center gap-2 border-b border-border px-3 py-2">
            {/* spec §6.2 会话切换下拉:标题 + 时间,当前项勾选。ChatPanel 按
                key={activeId} remount,onSelect 切换天然生效。无历史会话时隐藏。 */}
            {sessions.sessions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="切换会话"
                      data-testid="pi-session-switcher"
                    />
                  }
                >
                  <History className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-64 w-56 overflow-y-auto">
                  {sessions.sessions.map((s: AgentSessionDto) => {
                    const active = s.id === sessions.activeId
                    return (
                      <DropdownMenuItem
                        key={s.id}
                        data-testid={`pi-session-${s.id}`}
                        aria-current={active ? 'true' : undefined}
                        onClick={() => sessions.select(s.id)}
                        className={cn('flex-col items-start gap-0 py-1.5', active && 'bg-accent')}
                      >
                        <span className="flex w-full items-center gap-1.5">
                          <Check aria-hidden className={cn('size-3.5 shrink-0', !active && 'invisible')} />
                          <span className="min-w-0 flex-1 truncate">{s.title}</span>
                        </span>
                        <span className="pl-5 text-xs text-muted-foreground">{formatSessionTime(s.updatedAt)}</span>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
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
              <p>在服务端的 .env 中设置 DEEPSEEK_API_KEY(或 MINIMAX_API_KEY / ANTHROPIC_API_KEY)后重启服务,PI 即可使用。</p>
            </div>
          ) : configured === true && agent ? (
            <ChatPanel
              key={sessions.activeId ?? 'new'}
              agent={agent}
              sessionId={sessions.activeId}
              ensureSession={sessions.materialize}
              activateSession={sessions.activate}
              contextText={contextText}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">加载中…</div>
          )}
        </div>
      )}
      {/* 面板展开时收起浮动入口,避免两个 PI 入口同屏。 */}
      {!open && (
        <button
          type="button"
          aria-label="PI"
          onClick={() => setOpen(true)}
          className="fixed bottom-4 right-4 z-50 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105"
        >
          <Sparkles className="size-5" />
        </button>
      )}
    </>
  )
}
