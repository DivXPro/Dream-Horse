import { useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArrowCounterClockwise,
  CaretRight,
  CircleNotch,
  DotsThree,
  PencilSimple,
  PushPin,
} from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu.js'
import { useTranslation } from '@/i18n/index.js'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import type { AgentSessionDto, AgentSessionPatch } from './api.js'
import { groupSessionsByRecency } from './sessions.js'

export type SessionHistoryListProps = {
  open: boolean
  sessions: readonly AgentSessionDto[]
  activeId: string | null
  unreadSessionIds: ReadonlySet<string>
  onSelect: (sessionId: string) => void
  onUpdate: (sessionId: string, patch: AgentSessionPatch) => void
}

/** Session history rendered inside the chat panel, with rename/pin/archive actions. */
export function SessionHistoryList({
  open,
  sessions,
  activeId,
  unreadSessionIds,
  onSelect,
  onUpdate,
}: SessionHistoryListProps) {
  const { t } = useTranslation()
  const [showArchived, setShowArchived] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const renameCancelled = useRef(false)

  const activeSessions = useMemo(
    () => sessions.filter((session) => session.archivedAt === null),
    [sessions],
  )
  const archivedSessions = useMemo(
    () =>
      sessions
        .filter((session) => session.archivedAt !== null)
        .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)),
    [sessions],
  )
  const groups = useMemo(() => groupSessionsByRecency([...activeSessions]), [activeSessions])

  const startRename = (session: AgentSessionDto) => {
    renameCancelled.current = false
    setRenamingId(session.id)
    setRenameDraft(session.title)
  }

  const commitRename = (session: AgentSessionDto) => {
    if (renamingId !== session.id) return
    setRenamingId(null)
    const title = renameDraft.trim()
    if (!title || title === session.title) return
    onUpdate(session.id, { title })
  }

  const cancelRename = () => {
    renameCancelled.current = true
    setRenamingId(null)
  }

  const renderSession = (session: AgentSessionDto, archived: boolean) => {
    const active = session.id === activeId
    const pinned = session.pinnedAt !== null
    const running = session.running === true
    const unread = !running && unreadSessionIds.has(session.id)
    const title = session.title || t('agent.chat.newConversation')
    const renaming = renamingId === session.id
    return (
      <div
        key={session.id}
        data-testid={`pi-session-${session.id}`}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'group flex items-center gap-1 rounded-md px-1.5 py-1.5 text-sm select-none',
          active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
          archived && 'opacity-70',
        )}
      >
        {pinned ? (
          <PushPin
            weight="fill"
            aria-label={t('agent.history.pinned')}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        ) : null}
        {renaming ? (
          <input
            autoFocus
            value={renameDraft}
            aria-label={t('agent.history.renameInput')}
            {...NO_SUGGESTIONS}
            onChange={(event) => setRenameDraft(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                cancelRename()
              }
            }}
            onBlur={() => {
              if (renameCancelled.current) {
                renameCancelled.current = false
                return
              }
              commitRename(session)
            }}
            className="min-w-0 flex-1 rounded-sm bg-background px-1 py-0.5 text-sm outline-none ring-1 ring-border focus:ring-ring"
          />
        ) : (
          <button
            type="button"
            onClick={() => onSelect(session.id)}
            className={cn(
              'min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring',
              unread && 'font-medium text-foreground',
            )}
          >
            {title}
          </button>
        )}
        <div className="relative flex size-6 shrink-0 items-center justify-center">
          {running ? (
            <span
              data-testid={`pi-session-running-${session.id}`}
              role="status"
              aria-label={t('agent.history.running')}
              title={t('agent.history.running')}
              className="pointer-events-none absolute inset-0 flex items-center justify-center text-muted-foreground transition-opacity group-hover:opacity-0"
            >
              <CircleNotch
                aria-hidden="true"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            </span>
          ) : unread ? (
            <span
              data-testid={`pi-session-unread-${session.id}`}
              role="status"
              aria-label={t('agent.history.unread')}
              title={t('agent.history.unread')}
              className="pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity group-hover:opacity-0"
            >
              <span className="size-2 rounded-full bg-primary" />
            </span>
          ) : null}
          {!renaming ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('agent.history.actions', { title })}
                    onClick={(event) => event.stopPropagation()}
                    className="absolute inset-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  />
                }
              >
                <DotsThree className="size-4" weight="bold" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-36">
                <DropdownMenuItem onClick={() => startRename(session)}>
                  <PencilSimple />
                  {t('agent.history.rename')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onUpdate(session.id, { pinned: !pinned })}>
                  <PushPin />
                  {pinned ? t('agent.history.unpin') : t('agent.history.pin')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onUpdate(session.id, { archived: !archived })}>
                  {archived ? <ArrowCounterClockwise /> : <Archive />}
                  {archived ? t('agent.history.unarchive') : t('agent.history.archive')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      data-testid="pi-session-list"
      data-state={open ? 'open' : 'closed'}
      aria-hidden={!open}
      inert={!open}
      className={cn(
        'absolute inset-0 z-20 flex flex-col overflow-y-auto bg-card px-2 py-2 transition-[transform,opacity] duration-300 ease-out',
        open ? 'translate-x-0 opacity-100' : 'pointer-events-none -translate-x-4 opacity-0',
      )}
    >
      {activeSessions.length === 0 && archivedSessions.length === 0 ? (
        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
          {t('agent.history.empty')}
        </p>
      ) : null}
      {groups.map((group) => (
        <div
          key={`${group.label.key}:${JSON.stringify(group.label.params ?? {})}`}
          className="flex flex-col gap-0.5"
        >
          {/* 分组标签在渲染内经 t() 展开(分组只缓存 key+params),切语言即时重算。 */}
          <p className="px-1.5 pb-0.5 pt-2 text-xs text-muted-foreground">
            {group.label.params ? t(group.label.key, group.label.params) : t(group.label.key)}
          </p>
          {group.sessions.map((session) => renderSession(session, false))}
        </div>
      ))}
      {archivedSessions.length > 0 ? (
        <div className="mt-2 border-t border-border/70 pt-2">
          <button
            type="button"
            data-testid="pi-session-archived-toggle"
            aria-expanded={showArchived}
            onClick={() => setShowArchived((value) => !value)}
            className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs text-muted-foreground hover:bg-muted/60"
          >
            <CaretRight
              weight="bold"
              className={cn(
                'size-3 shrink-0 transition-transform duration-150',
                showArchived && 'rotate-90',
              )}
            />
            <Archive className="size-3.5 shrink-0" />
            <span className="flex-1 text-left">{t('agent.history.archived')}</span>
            <span className="tabular-nums">{archivedSessions.length}</span>
          </button>
          {showArchived ? (
            <div data-testid="pi-session-archived-list" className="mt-0.5 flex flex-col gap-0.5">
              {archivedSessions.map((session) => renderSession(session, true))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
