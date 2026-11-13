import { useEffect, useMemo, useState } from 'react'
import { List as Menu, ChatCircleDots as MessageSquarePlus, Sparkle as Sparkles, Trash as Trash2, X } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button.js'
import { IconSwap } from '../components/ui/icon-swap.js'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip.js'
import { useTranslation } from '@/i18n/index.js'
import type { AppLanguage } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { appConfig } from '../config.js'
import { listAgentProviders } from './api.js'
import { buildAgentContext } from './context.js'
import { groupSessionsByRecency, useAgentSessions } from './sessions.js'
import { ChatPanel } from './ChatPanel.js'
import { AGENT_PROMPT_EVENT } from './prompt-request.js'
import type { AgentPromptRequest } from './prompt-request.js'

/**
 * The global Dream Loom（织梦机） chat: a floating bubble (bottom-right) that expands into a
 * chat panel above every view. Mounted once in AppShell.
 */
export function PiChat() {
  const runtime = useAppRuntime()
  const { route } = useHashRoute()
  const [open, setOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [pendingPrompt, setPendingPrompt] = useState<AgentPromptRequest | null>(null)
  const agent = runtime.agent
  // useTranslation 让 language 变化时组件重渲染,上下文文案随之切到当前 UI 语言
  // (服务端 prompt 已按请求 locale 本地化,上下文必须同语言)。
  const { t, i18n } = useTranslation()
  // Agent 上下文只有 zh-CN / en 两份(服务端 persona 也只认这四种 UI 语言里
  // 的中英双份指南)。ja/ru 走英文上下文:persona 会要求用日/俄文交流,而
  // 模型可读的状态描述保持英文即可。
  const language: AppLanguage = i18n.language === 'zh-CN' ? 'zh-CN' : 'en'
  // 用户当前操作状态(编辑哪个剧目/场景、哪个视图),随每次 chat 请求作为
  // 背景提示提交,让 agent 无需反问「哪一集」。
  const contextText = useMemo(() => buildAgentContext(runtime, route, language), [runtime, route, language])
  const sessions = useAgentSessions(
    useMemo(
      () =>
        agent ?? {
          baseUrl: appConfig.apiBase,
          dramaId: runtime.dramaId ?? '',
          fetchFn: fetch,
        },
      [agent],
    ),
  )

  // 历史列表按相对时间成组(今天/昨天/7 天内/30 天内/更早按月),条目不再
  // 显示具体时间——DeepSeek chat list 的惯例。
  const sessionGroups = useMemo(() => groupSessionsByRecency(sessions.sessions), [sessions.sessions])

  useEffect(() => {
    const onPrompt = (event: Event) => {
      const prompt = (event as CustomEvent<unknown>).detail
      if (typeof prompt === 'string') {
        if (!prompt.trim()) return
        setPendingPrompt({ text: prompt })
      } else {
        if (!prompt || typeof prompt !== 'object') return
        const request = prompt as Partial<AgentPromptRequest>
        if (typeof request.text !== 'string' || !request.text.trim()) return
        setPendingPrompt(request as AgentPromptRequest)
      }
      setHistoryOpen(false)
      setOpen(true)
    }
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    return () => window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
  }, [])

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
      // Escape 先收历史侧栏,再关整个面板。
      if (e.key !== 'Escape') return
      if (historyOpen) setHistoryOpen(false)
      else setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, historyOpen])

  // 面板关闭时历史侧栏一并复位,下次打开从收起态开始。
  useEffect(() => {
    if (!open) setHistoryOpen(false)
  }, [open])

  return (
    <>
      {open && (
        <div className="fixed bottom-4 right-4 z-50 h-[60vh] w-[400px] max-w-[calc(100vw-2rem)]">
        {/* 历史会话侧栏:从 chat 框左侧滑出的一层,高度与框体一致(inset-y-0)。
            右缘向 chat 底下探入 24px(-mr-6):面板的圆角缺口被侧栏填平,
            面板 z-10 盖住探入部分,滑出时呈一体延伸感。
            面板打开期间常驻挂载,开闭都走纯滑动过渡(无淡入淡出):收起时
            translate-x-full 完全藏到面板底下(面板宽 400px > 侧栏 240px,
            z-10 盖住),开 500ms ease-out、收 300ms ease-in(不对称,开慢收快),
            滑入滑出清晰可辨;关闭态 pointer-events-none + aria-hidden + inert。 */}
        <div
          data-testid="pi-session-list"
          data-state={historyOpen ? 'open' : 'closed'}
          aria-hidden={!historyOpen}
          inert={!historyOpen}
          className={cn(
            'absolute inset-y-0 right-full -mr-6 z-0 flex w-60 flex-col gap-0.5 overflow-y-auto rounded-l-xl border border-border bg-card py-1.5 pl-1.5 pr-7 text-card-foreground shadow-xl transition-transform',
            historyOpen
              ? 'translate-x-0 duration-500 ease-out'
              : 'pointer-events-none translate-x-full duration-300 ease-in',
          )}
        >
          {sessionGroups.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">{t('agent.history.empty')}</p>
          ) : (
            sessionGroups.map((group) => (
              <div key={`${group.label.key}:${JSON.stringify(group.label.params ?? {})}`} className="flex flex-col gap-0.5">
                {/* 分组标签在渲染内经 t() 展开(分组只缓存 key+params),切语言即时重算。 */}
                <p className="px-1.5 pb-0.5 pt-2 text-xs text-muted-foreground">
                  {group.label.params ? t(group.label.key, group.label.params) : t(group.label.key)}
                </p>
                {group.sessions.map((s) => {
                  const active = s.id === sessions.activeId
                  return (
                    <div
                      key={s.id}
                      data-testid={`pi-session-${s.id}`}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => {
                        sessions.select(s.id)
                        setHistoryOpen(false)
                      }}
                      className={cn(
                        'group flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1.5 text-sm select-none',
                        active ? 'bg-accent' : 'hover:bg-accent/60',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{s.title}</span>
                      {/* 删除按钮在文档流内占独立位宽(shrink-0,不可见时也占位),
                          不再绝对定位压标题——标题 truncate 以它为边界。 */}
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('agent.history.deleteSession', { title: s.title })}
                        className="shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                        onClick={(event) => {
                          event.stopPropagation()
                          void sessions.remove(s.id)
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )
                })}
              </div>
            ))
          )}
        </div>
        <div
          data-testid="pi-panel"
          className="relative z-10 flex h-full w-full flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xl"
        >
          <header className="flex items-center gap-2 border-b border-border px-3 py-2">
            {/* 历史侧栏开关:三横条 ↔ 关闭 图标随 historyOpen 切换。 */}
            <Tooltip delay={400}>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('agent.history.toggle')}
                    aria-expanded={historyOpen}
                    onClick={() => setHistoryOpen((value) => !value)}
                  />
                }
              >
                {/* 历史侧栏开关:三横条 ↔ 关闭,共享 IconSwap(transitions.dev icon-swap 配方)。 */}
                <IconSwap state={historyOpen ? 'b' : 'a'} iconA={<Menu />} iconB={<X />} />
              </TooltipTrigger>
              <TooltipContent>{t('agent.history.toggle')}</TooltipContent>
            </Tooltip>
            <div className="ml-auto flex items-center gap-1">
              <Tooltip delay={400}>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('agent.history.newSession')}
                      onClick={() => void sessions.createNew()}
                    />
                  }
                >
                  <MessageSquarePlus className="size-4" />
                </TooltipTrigger>
                <TooltipContent>{t('agent.history.newSession')}</TooltipContent>
              </Tooltip>
              <Tooltip delay={400}>
                <TooltipTrigger
                  render={
                    <Button variant="ghost" size="icon" aria-label={t('agent.history.close')} onClick={() => setOpen(false)} />
                  }
                >
                  <X className="size-4" />
                </TooltipTrigger>
                <TooltipContent>{t('agent.history.close')}</TooltipContent>
              </Tooltip>
            </div>
          </header>
          {configured === false ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
              <p className="font-medium text-foreground">{t('agent.unconfigured.title')}</p>
              <p>{t('agent.unconfigured.detail')}</p>
            </div>
          ) : configured === true && agent ? (
            <ChatPanel
              // 只有显式导航才换 key 重建面板;activate(首回合后把会话设为
              // active)只更历史高亮,不能 remount 正在自动续跑的对话。
              key={sessions.panelKey}
              agent={agent}
              sessionId={sessions.panelSessionId}
              ensureSession={sessions.materialize}
              activateSession={sessions.activate}
              contextText={contextText}
              pendingPrompt={pendingPrompt ?? undefined}
              onPendingPromptSent={() => setPendingPrompt(null)}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('common.loading')}</div>
          )}
        </div>
        </div>
      )}
      {/* 面板展开时收起浮动入口,避免两个 Dream Loom（织梦机） 入口同屏。 */}
      {!open && (
        <button
          type="button"
          aria-label={t('agent.openChat')}
          onClick={() => setOpen(true)}
          className="fixed bottom-4 right-4 z-50 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105"
        >
          <Sparkles className="size-5" />
        </button>
      )}
    </>
  )
}
