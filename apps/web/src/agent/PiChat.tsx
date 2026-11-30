import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ClockCounterClockwise as History, ChatCircleDots as MessageSquarePlus, Minus, X } from '@phosphor-icons/react'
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
import type { AgentProviderCatalog } from './api.js'
import { buildAgentContext } from './context.js'
import { useAgentSessions } from './sessions.js'
import { SessionHistoryList } from './SessionHistoryList.js'
import { ChatPanel } from './ChatPanel.js'
import { AGENT_PROMPT_EVENT } from './prompt-request.js'
import type { AgentPromptRequest } from './prompt-request.js'
import { AgentAvatar } from './AgentAvatar.js'
import { AgentProfileDialog } from './AgentProfileDialog.js'
import { DEFAULT_AGENT_PROFILE, getAgentProfile, saveAgentProfile } from './profile.js'
import type { AgentProfile } from './profile.js'
import { GenerationQueue } from '../components/GenerationQueue.js'

/**
 * 梦马 is mounted once in AppShell and docks beside Camera Studio on desktop.
 */
export function PiChat({ stageLauncher }: { stageLauncher?: HTMLElement | null | undefined } = {}) {
  const runtime = useAppRuntime()
  const { route } = useHashRoute()
  const settingsOpen = route.name === 'settings'
  const panelId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const docked = stageLauncher !== undefined
  const [panelVisibility, setPanelVisibility] = useState<'unopened' | 'open' | 'minimized'>('unopened')
  const open = panelVisibility === 'open'
  const [historyOpen, setHistoryOpen] = useState(false)
  const [providerCatalog, setProviderCatalog] = useState<AgentProviderCatalog | null>(null)
  const configured = providerCatalog?.providers.some(({ capabilities }) => capabilities.models.length > 0)
  const [pendingPrompt, setPendingPrompt] = useState<AgentPromptRequest | null>(null)
  const [profile, setProfile] = useState<AgentProfile>(DEFAULT_AGENT_PROFILE)
  const [profileOpen, setProfileOpen] = useState(false)
  const agent = runtime.agent
  // useTranslation 让 language 变化时组件重渲染,上下文文案随之切到当前 UI 语言
  // (服务端 prompt 已按请求 locale 本地化,上下文必须同语言)。
  const { t, i18n } = useTranslation()
  // Agent 上下文只有 zh-CN / en 两份(服务端 persona 也只认这四种 UI 语言里
  // 的中英双份指南)。ja/ru 走英文上下文:persona 会要求用日/俄文交流,而
  // 模型可读的状态描述保持英文即可。
  const language: AppLanguage = i18n.language === 'zh-CN' ? 'zh-CN' : 'en'
  useEffect(() => {
    if (!agent) return
    let cancelled = false
    void getAgentProfile(agent).then((saved) => { if (!cancelled) setProfile(saved) }, () => {})
    return () => { cancelled = true }
  }, [agent])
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

  const currentSession = sessions.sessions.find((session) => session.id === sessions.panelSessionId)
  const currentTitle = currentSession?.title.trim() || t('agent.chat.newConversation')
  const headerTitle = historyOpen ? t('agent.history.toggle') : currentTitle

  useEffect(() => {
    const onPrompt = (event: Event) => {
      const prompt = (event as CustomEvent<unknown>).detail
      if (typeof prompt === 'string') {
        if (!prompt.trim()) return
        setPendingPrompt({ text: prompt })
      } else {
        if (!prompt || typeof prompt !== 'object') return
        const request = prompt as Partial<AgentPromptRequest>
        if (typeof request.text !== 'string' || (!request.text.trim() && !request.files?.length)) return
        setPendingPrompt(request as AgentPromptRequest)
      }
      setHistoryOpen(false)
      setPanelVisibility('open')
    }
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    return () => window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
  }, [])

  useEffect(() => {
    if (!open || !agent) return
    let cancelled = false
    listAgentProviders(agent)
      .then((catalog) => {
        if (!cancelled) setProviderCatalog(catalog)
      })
      .catch(() => {
        if (!cancelled) setProviderCatalog({ providers: [], defaultProvider: null })
      })
    return () => {
      cancelled = true
    }
  }, [open, agent, settingsOpen])

  useEffect(() => {
    if (!open || docked) return
    const onKey = (e: KeyboardEvent) => {
      // Escape 先收历史列表,再关整个面板。
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (historyOpen) setHistoryOpen(false)
      else setPanelVisibility('minimized')
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, historyOpen, docked])

  // 面板关闭时历史列表一并复位,下次打开从收起态开始。
  useEffect(() => {
    if (!open) setHistoryOpen(false)
  }, [open])

  useEffect(() => {
    if (docked && open) panelRef.current?.focus()
  }, [docked, open])

  function minimize() {
    setPanelVisibility('minimized')
    if (docked) launcherRef.current?.focus()
  }

  function onDockKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === ',' && (event.metaKey || event.ctrlKey)) return
    // Camera Studio listens for editor shortcuts on window.
    event.stopPropagation()
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    if (historyOpen) setHistoryOpen(false)
    else minimize()
  }

  const launcher = (
    <button
      ref={launcherRef}
      type="button"
      aria-label={t('agent.openChat')}
      aria-expanded={open}
      aria-controls={panelVisibility === 'unopened' ? undefined : panelId}
      title={docked ? t('agent.openChat') : undefined}
      onClick={() => open ? minimize() : setPanelVisibility('open')}
      onKeyDown={docked ? onDockKeyDown : undefined}
      className={cn(
        'appearance-none border-0 bg-transparent p-0 transition-transform hover:scale-105',
        docked ? 'flex size-10 items-center justify-center rounded-lg hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent' : 'fixed right-4 bottom-4 z-50 size-16',
      )}
    >
      <AgentAvatar profile={profile} testId="agent-chat-avatar" />
    </button>
  )

  return (
    <>
      {panelVisibility !== 'unopened' && (
        <div
          ref={panelRef}
          id={panelId}
          role={docked ? 'complementary' : undefined}
          aria-label={docked ? t('agent.openChat') : undefined}
          hidden={!open}
          tabIndex={docked ? -1 : undefined}
          onKeyDown={docked ? onDockKeyDown : undefined}
          className={docked
            ? 'relative z-10 h-full w-[400px] max-w-[40vw] shrink-0 outline-none'
            : 'fixed bottom-4 right-4 z-50 h-[60vh] w-[400px] max-w-[calc(100vw-2rem)]'}
        >
        <div
          data-testid="pi-panel"
          className={cn(
            'relative z-10 flex h-full w-full flex-col overflow-hidden border-border bg-card text-card-foreground',
            docked ? 'border-l' : 'rounded-[22px] border shadow-xl',
          )}
        >
          {open && <header data-testid="pi-chat-header" className="flex items-center gap-1 px-2 py-1">
            <Tooltip delay={400}>
              <TooltipTrigger render={<Button variant="ghost" size="icon" className="size-10 shrink-0 rounded-lg p-0.5" aria-label={t('agent.profile.customize')} onClick={() => setProfileOpen(true)} />}>
                <AgentAvatar profile={profile} testId="agent-header-avatar" />
              </TooltipTrigger>
              <TooltipContent>{t('agent.profile.customize')}</TooltipContent>
            </Tooltip>
            <p data-testid="pi-chat-title" className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={headerTitle}>{headerTitle}</p>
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
                {/* 历史列表开关:时钟回溯 ↔ 关闭,共享 IconSwap(transitions.dev icon-swap 配方)。 */}
                <IconSwap state={historyOpen ? 'b' : 'a'} iconA={<History />} iconB={<X />} />
              </TooltipTrigger>
              <TooltipContent>{t('agent.history.toggle')}</TooltipContent>
            </Tooltip>
            <div className="flex shrink-0 items-center gap-1">
              <Tooltip delay={400}>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('agent.history.newSession')}
                      onClick={() => {
                        void sessions.createNew()
                        setHistoryOpen(false)
                      }}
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
                    <Button variant="ghost" size="icon" aria-label={t('agent.history.close')} onClick={minimize} />
                  }
                >
                  <Minus className="size-4" />
                </TooltipTrigger>
                <TooltipContent>{t('agent.history.close')}</TooltipContent>
              </Tooltip>
            </div>
          </header>}
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              aria-hidden={historyOpen}
              inert={historyOpen}
              className="flex min-h-0 flex-1 flex-col"
            >
              {configured === false ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">{t('agent.unconfigured.title')}</p>
                  <p>{t('agent.unconfigured.detail')}</p>
                </div>
              ) : configured === true && agent && providerCatalog ? (
                <ChatPanel
                  // 只有显式导航才换 key 重建面板;activate(首回合后把会话设为
                  // active)只更历史高亮,不能 remount 正在自动续跑的对话。
                  key={sessions.panelKey}
                  agent={agent}
                  sessionId={sessions.panelSessionId}
                  providerCatalog={providerCatalog}
                  sessionModel={currentSession?.modelSelection ?? null}
                  ensureSession={sessions.materialize}
                  activateSession={sessions.activate}
                  contextText={contextText}
                  pendingPrompt={pendingPrompt ?? undefined}
                  onPendingPromptSent={() => setPendingPrompt(null)}
                  onSessionUpdated={(session, fields) => sessions.upsert(session, fields ?? { title: session.title })}
                />
              ) : (
                <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('common.loading')}</div>
              )}
            </div>
            {open && <SessionHistoryList
              open={historyOpen}
              sessions={sessions.sessions}
              activeId={sessions.activeId}
              onSelect={(sessionId) => {
                sessions.select(sessionId)
                setHistoryOpen(false)
              }}
              onUpdate={(sessionId, patch) => {
                void sessions.update(sessionId, patch)
              }}
            />}
          </div>
        </div>
        </div>
      )}
      <AgentProfileDialog open={profileOpen} profile={profile} onOpenChange={setProfileOpen} onSave={async (next) => {
        if (!agent) return
        const previous = profile
        setProfile(next)
        try { await saveAgentProfile(agent, next) } catch (error) { setProfile(previous); throw error }
      }} />
      {docked ? stageLauncher && createPortal(launcher, stageLauncher) : !open && launcher}
      <GenerationQueue chatOpen={open && !docked} />
    </>
  )
}
