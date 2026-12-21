import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Robot, Users, UsersThree } from '@phosphor-icons/react'
import type { SharedWorkbench, WorkbenchHandle } from '@dreamerbird/workbench'
import { createRemoteScene, type RemoteScene, type RemoteStatus } from '@dreamloom/script-core/p3'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'
import { guardDesktopStageNavigation } from './desktopNavigation.js'
import { activateStageProtocol, StageActivationUncertain, loadStageSceneSession, setSceneCollaboration, watchStageScene, type StageSceneSession } from './sceneSync.js'
import {
  mergeAgentCollaborationActivity,
  readAgentCollaborationActivity,
  useAgentCollaborationActivity,
} from './agentCollaborationActivity.js'
import { readStageObjectNames } from './stageObjectNames.js'

// Ending a property edit can reflow the SDK toolbar between down and up.
// Keep the click on its original button as the selection controls change.
function captureToolbarPress(event: React.PointerEvent<HTMLButtonElement>) {
  if (event.button === 0) event.currentTarget.setPointerCapture?.(event.pointerId)
}

type LocalDraft = { uid: string; revision: number; fields: string[] }

type Props = {
  sceneUrl: string
  session: StageSceneSession
  studio: RefObject<WorkbenchHandle | null>
  ready: boolean
  disabled: boolean
  connection?: SharedWorkbench
  onReload(session: StageSceneSession): void
}

export function useStageCollaboration({ sceneUrl, session, studio, ready, disabled, connection, onReload }: Props) {
  const { t } = useTranslation()
  const shared = !!session.collaboration
  // The legacy position form and mode switch cannot write protocol 4 scenes.
  const viewer = session.protocol === 4 || session.canEdit === false
  const client = useRef<RemoteScene | null>(null)
  const editing = useRef(false)
  const [input, setInput] = useState<LocalDraft | null>(null)
  const [status, setStatus] = useState<RemoteStatus>()
  const [sharedView, setSharedView] = useState<ReturnType<SharedWorkbench['view']>>()
  useEffect(() => {
    if (!connection) { setSharedView(undefined); return }
    const update = () => setSharedView(connection.view())
    update()
    return connection.subscribe(update)
  }, [connection])
  const [switching, setSwitching] = useState(false)
  const [failed, setFailed] = useState(false)
  const dirty = !!input || !!status?.draft || status?.phase === 'saving'
  const blocked = dirty || switching || !!(sharedView?.pending || sharedView?.editing || sharedView?.draft || sharedView?.lease)

  useLayoutEffect(() => {
    const editor = studio.current
    if (session.protocol === 4 || ((!shared && !viewer) || !ready || !editor)) return
    let active = true
    let stop: (() => void) | undefined
    // Workbench locks synchronously and finishes flushing before resolving.
    // Keep it locked for the entire lifetime of the shared session.
    void editor.setReadOnly(true).then(() => {
      if (!active || !shared) return
      const remote = createRemoteScene({
        url: sceneUrl,
        initial: { state: session.scene.state, revision: session.scene.revision },
        isBusy: () => editing.current || editor.hasTemporaryChanges(),
        apply: (content) => editor.applySceneState(content),
        onChange: setStatus,
      })
      client.current = remote
      setStatus(remote.status())
      stop = watchStageScene(sceneUrl, (revision) => {
        if (revision > remote.status().revision) void remote.refresh()
      }, () => void remote.refresh())
    }).catch(() => { if (active) setFailed(true) })
    return () => {
      active = false
      stop?.()
      client.current?.close()
      client.current = null
    }
  }, [ready, studio, shared, viewer, sceneUrl, session])

  useEffect(() => {
    if (!blocked) return
    return guardDesktopStageNavigation(async () => {
      toast.info(t('stage.editor.share.finish'))
      throw new Error('Scene changes pending')
    })
  }, [blocked, t])

  useEffect(() => {
    if (status?.phase !== 'disabled' || blocked) return
    let active = true
    void loadStageSceneSession(sceneUrl).then(
      (latest) => { if (active) onReload(latest) },
      () => { if (active) setFailed(true) },
    )
    return () => { active = false }
  }, [blocked, status?.phase, sceneUrl, onReload])

  const toggleDisabled = viewer || disabled || blocked || (shared && status?.phase !== 'ready')

  async function toggle() {
    const editor = studio.current
    if (!editor || toggleDisabled) return
    if (editor.hasTemporaryChanges()) {
      toast.info(t('stage.editor.share.finish'))
      return
    }
    setSwitching(true)
    try {
      if (!shared) await editor.setReadOnly(true)
      if (editor.hasTemporaryChanges() || session.state.hasUnsavedChanges()) throw new Error('Scene edits pending')
      const latest = await setSceneCollaboration(sceneUrl, status?.revision ?? session.revision(), !shared)
      onReload(latest)
    } catch {
      if (!shared) await editor.setReadOnly(false).catch(() => {})
      toast.error(t('stage.operationFailed'))
      setSwitching(false)
      void client.current?.refresh()
    }
  }

  async function activateFull() {
    const editor = studio.current
    if (!editor || disabled || blocked || viewer || shared) return
    if (editor.hasTemporaryChanges()) {
      toast.info(t('stage.editor.share.finish'))
      return
    }
    setSwitching(true)
    let activated = false
    try {
      await editor.setReadOnly(true)
      if (editor.hasTemporaryChanges() || session.state.hasUnsavedChanges()) throw new Error('Scene edits pending')
      const revision = session.revision()
      const latest = await activateStageProtocol(sceneUrl, revision)
      activated = true
      onReload(latest)
    } catch (cause) {
      if (activated || cause instanceof StageActivationUncertain) { setFailed(true); return }
      await editor.setReadOnly(false).catch(() => {})
      toast.error(t('stage.operationFailed'))
      setSwitching(false)
    }
  }

  const fullButton = !shared && !viewer ? (
    <Tooltip delay={150}>
      <TooltipTrigger render={<Button type="button" size="icon-sm" variant="ghost" className="cs-toolbar-button"
        aria-label={t('stage.editor.share.startFull')} data-testid="stage-share-full" onPointerDown={captureToolbarPress}
        disabled={disabled || blocked} onClick={() => void activateFull()} />}>
        <UsersThree size={18} />
      </TooltipTrigger>
      <TooltipContent>{t('stage.editor.share.startFull')}</TooltipContent>
    </Tooltip>
  ) : null

  const label = t(shared ? 'stage.editor.share.stop' : 'stage.editor.share.start')
  const toggleButton = (
    <Tooltip delay={150}>
      <TooltipTrigger render={
        <Button type="button" size="icon-sm" variant="ghost" className="cs-toolbar-button" aria-label={label} aria-pressed={shared}
          data-testid="stage-share-toggle" onPointerDown={captureToolbarPress} disabled={toggleDisabled} onClick={() => void toggle()} />
      }>
        <Users size={18} weight={shared ? 'fill' : 'regular'} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )

  const bar = session.protocol === 4 ? (
    <Protocol4Status view={sharedView} blocked={blocked} studio={studio.current} />
  ) : failed ? (
    <div className="flex items-center justify-center gap-2 p-1 text-xs" role="alert">
      {t('stage.editor.loadFailed')}
      <Button size="sm" onClick={() => location.reload()}>{t('stage.editor.reload')}</Button>
    </div>
  ) : status && client.current ? (
    <PositionBar status={status} remote={client.current} disabled={switching || viewer} input={input}
      edit={(next) => {
        editing.current = !!next
        setInput(next)
      }} />
  ) : null

  return { bar, toggleButton: <>{session.protocol !== 4 && toggleButton}{fullButton}</>, blocked, switching }
}

function PositionBar({ status, remote, disabled, input, edit }: {
  status: RemoteStatus
  remote: RemoteScene
  disabled: boolean
  input: LocalDraft | null
  edit(next: LocalDraft | null): void
}) {
  const { t } = useTranslation()
  const [uid, setUid] = useState('')
  const { phase, revision, targets, draft } = status
  const target = draft ?? targets.find((item) => item.uid === uid) ?? targets[0]
  const fields = input?.fields ?? target?.position.map(String)
  const editable = !draft && !disabled && (phase === 'ready' || phase === 'pending')
  const valid = input?.fields.every((v) => v !== '' && Number.isFinite(Number(v)))
  const showRetry = phase === 'offline' || (phase === 'rejected' && !draft)
  const showDiscard = (input || draft) && phase !== 'saving'

  function submit() {
    if (!input || !valid || !editable) return
    // The SDK keeps the submitted coordinates until acknowledged or discarded.
    const [x, y, z] = input.fields
    void remote.move(input.uid, [Number(x), Number(y), Number(z)], input.revision)
    if (remote.status().draft) edit(null)
  }

  return (
    <form className="flex flex-wrap items-center justify-center gap-2 border-b bg-card px-3 py-1.5 text-xs"
      onKeyDown={(event) => event.stopPropagation()}
      onSubmit={(event) => { event.preventDefault(); submit() }}>
      <span role="status" data-testid="stage-share-status" data-phase={phase} data-revision={revision}>
        {t(`stage.editor.share.${phase}`)} · v{revision}
      </span>
      {target && fields ? (
        <>
          <Select value={target.uid} disabled={!!input || !editable} onValueChange={(value) => setUid(value ?? '')}
            items={targets.map((item) => ({ value: item.uid, label: item.name ?? item.uid }))}>
            <SelectTrigger size="sm" className="max-w-44 text-xs" aria-label={t('stage.editor.share.target')}
              data-testid="stage-share-uid" data-uid={target.uid}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {targets.map((item) => <SelectItem key={item.uid} value={item.uid}>{item.name ?? item.uid}</SelectItem>)}
            </SelectContent>
          </Select>
          {['X', 'Y', 'Z'].map((axis, index) => (
            <label key={axis} className="flex items-center gap-1">
              {axis}
              <Input type="number" step="any" required className="h-7 w-20 px-1.5 tabular-nums md:text-xs"
                data-testid={`stage-share-${axis.toLowerCase()}`} value={fields[index]} disabled={!editable}
                onChange={(event) => edit({
                  uid: input?.uid ?? target.uid,
                  revision: input?.revision ?? revision,
                  fields: fields.map((v, i) => i === index ? event.target.value : v),
                })} />
            </label>
          ))}
          <Button size="sm" type="submit" data-testid="stage-share-move" disabled={!valid || !editable}>
            {t('stage.editor.share.move')}
          </Button>
        </>
      ) : <span>{t('stage.editor.share.empty')}</span>}
      {showRetry && (
        <Button size="sm" variant="outline" type="button" data-testid="stage-share-retry"
          onClick={() => void remote.retry()}>{t('common.retry')}</Button>
      )}
      {showDiscard && (
        <Button size="sm" variant="outline" type="button" data-testid="stage-share-discard"
          onClick={() => { edit(null); void remote.discard() }}>{t('stage.editor.share.discard')}</Button>
      )}
    </form>
  )
}

/** Protocol 4 controls for the desktop editor, whose scene session is owned by its host. */
export function DesktopCollaboration({ sceneUrl, studio, connection, revision, disabled, onReload, onBlockedChange }: {
  sceneUrl: string
  studio: WorkbenchHandle
  connection?: SharedWorkbench
  revision(): number
  disabled: boolean
  onReload(): void
  onBlockedChange?(blocked: boolean): void
}) {
  const { t } = useTranslation()
  const [view, setView] = useState<ReturnType<SharedWorkbench['view']>>()
  const [switching, setSwitching] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!connection) { setView(undefined); return }
    const update = () => setView(connection.view())
    update()
    return connection.subscribe(update)
  }, [connection])
  const blocked = switching || !!(view?.pending || view?.editing || view?.draft || view?.lease)
  useEffect(() => {
    onBlockedChange?.(blocked)
    return () => onBlockedChange?.(false)
  }, [blocked, onBlockedChange])

  async function activate() {
    if (disabled || blocked || connection) return
    if (studio.hasTemporaryChanges()) { toast.info(t('stage.editor.share.finish')); return }
    setSwitching(true)
    let activated = false
    try {
      await studio.setReadOnly(true)
      if (studio.hasTemporaryChanges()) throw new Error('Scene edits pending')
      const current = revision()
      await activateStageProtocol(sceneUrl, current)
      activated = true
      onReload()
    } catch (cause) {
      if (activated || cause instanceof StageActivationUncertain) { setFailed(true); return }
      await studio.setReadOnly(false).catch(() => {})
      toast.error(t('stage.operationFailed'))
      setSwitching(false)
    }
  }

  if (failed) return <div role="alert">{t('stage.editor.loadFailed')} <Button size="sm" onClick={() => location.reload()}>{t('stage.editor.reload')}</Button></div>
  if (connection) return <Protocol4Status view={view} blocked={blocked} studio={studio} />
  return (
    <Tooltip delay={150}>
      <TooltipTrigger render={<Button type="button" size="icon-sm" variant="ghost" className="cs-toolbar-button"
        aria-label={t('stage.editor.share.startFull')} data-testid="stage-share-full" onPointerDown={captureToolbarPress}
        disabled={disabled || blocked} onClick={() => void activate()} />}>
        <UsersThree size={18} />
      </TooltipTrigger>
      <TooltipContent>{t('stage.editor.share.startFull')}</TooltipContent>
    </Tooltip>
  )
}


function readActivityTargetNames(
  studio: WorkbenchHandle | null | undefined,
  view: ReturnType<SharedWorkbench['view']> | undefined,
  uids: readonly string[],
) {
  if (!studio || !uids.length) return []
  const keys = new Map((view?.targets ?? []).map((target) => [target.uid, target.key]))
  const names = readStageObjectNames(studio.sceneProps.project)
  const result: string[] = []
  for (const uid of uids) {
    const key = keys.get(uid)
    if (!key) continue
    const name = names.get(key) ?? key
    if (name && !result.includes(name)) result.push(name)
  }
  return result
}

function Protocol4Status({ view, blocked, studio }: {
  view: ReturnType<SharedWorkbench['view']> | undefined
  blocked: boolean
  studio?: WorkbenchHandle | null
}) {
  const { t } = useTranslation()
  const localActivity = useAgentCollaborationActivity(view?.snapshot?.scene)
  const activity = mergeAgentCollaborationActivity(localActivity, readAgentCollaborationActivity(view))
  const targets = activity.editing ? readActivityTargetNames(studio, view, activity.targets) : []
  const targetLabel = targets.length > 0
    ? t('stage.editor.share.agentEditingTarget', { names: targets.join(', ') })
    : t('stage.editor.share.agentCollaborating')
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 border-b bg-card px-3 py-1.5 text-xs"
      role="status" data-testid="stage-share-p4-status" data-editing={activity.editing ? 'true' : 'false'}>
      {t(view?.online ? 'stage.editor.share.fullOnline' : 'stage.editor.share.fullOffline')}
      {view?.status && <span>· v{view.status.revision}</span>}
      {activity.editing && (
        <Tooltip delay={150}>
          <TooltipTrigger render={
            <span tabIndex={0} className="inline-flex items-center gap-1 rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="stage-share-agent-status">
              <Robot size={14} aria-hidden />
              {t('stage.editor.share.agentCollaborating')}
            </span>
          } />
          <TooltipContent>{targetLabel}</TooltipContent>
        </Tooltip>
      )}
      {view && !view.online && <Button size="sm" variant="outline" disabled={blocked} onClick={() => location.reload()}>{t('stage.editor.reload')}</Button>}
    </div>
  )
}
