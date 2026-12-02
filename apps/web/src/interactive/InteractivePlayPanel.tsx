import { useLayoutEffect, useRef, useState } from 'react'
import {
  createMemoryEntityDictionary,
  displayBlockText,
  renderTransitionText,
} from '@dreamloom/script-core'
import type { EntityDictionary, ScriptNode } from '@dreamloom/script-core'
import type {
  FilmAction,
  FilmChoiceStyle,
  FilmInteractionResult,
  FilmManifestV1,
  FilmNode,
  FilmPlayerSnapshot,
  MediaTicket,
  VisitToken,
} from '@dreamloom/wrangler'
import { bindVideoVisit, type VideoVisitBinding, type VideoVisitOptions, type VideoVisitStatus } from '@dreamloom/wrangler/web'
import { ArrowClockwise } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { findFilmNode, type FilmPlaybackDraft } from './film-playback.js'
import { useInteractiveLabels } from './interactive-labels.js'

export type InteractivePlayPanelProps = FilmPlaybackDraft & {
  view: FilmPlayerSnapshot
  dictionary?: EntityDictionary
  trial?: boolean
  onChoose: (edgeId: string, visit: VisitToken) => void
  onRestart: () => void
}

export type InteractivePlayStageProps = {
  view: FilmPlayerSnapshot
  node: FilmNode
  onCompleteMedia: (ticket: MediaTicket) => void
  onMediaTime: (ticket: MediaTicket, timeMs: number) => void
  onChooseMedia: (edgeId: string, ticket: MediaTicket, timeMs: number) => boolean
  onTriggerAction: (actionId: string, ticket: MediaTicket, timeMs: number) => FilmInteractionResult
}

const emptyDictionary = createMemoryEntityDictionary()

function blockText(block: ScriptNode, dictionary: EntityDictionary, omittedLabel: string) {
  if (block.type === 'transition' && block.kind) return renderTransitionText(block.kind)
  if (block.type !== 'sceneHeading') return displayBlockText(block, dictionary)
  if (block.omitted) return omittedLabel
  const text = displayBlockText(block, dictionary)
  return text.trim() || [
    block.intExt,
    block.setId && dictionary.getSet(block.setId)?.name,
    block.timeOfDay,
  ].filter(Boolean).join(' · ')
}

const diagnostics = {
  missingEntry: ['请设置一个有效的入口节点。', 'Set a valid entry node.'],
  missingTarget: ['连线指向一个不存在的节点。', 'The connection leads to a missing node.'],
  noAvailableExit: ['当前节点没有可用的出口。', 'This node has no available exits.'],
  automaticStepLimit: ['已达到自动继续的步数上限。', 'The automatic step limit was reached.'],
  missingMediaAsset: ['当前节点还没有绑定视频。', 'This node has no video attached.'],
} satisfies Record<NonNullable<FilmPlayerSnapshot['diagnostic']>['code'], readonly [string, string]>

const choiceLayouts = {
  list: 'grid gap-1.5',
  subtitle: 'grid gap-1 rounded-lg bg-zinc-900 p-2 text-white',
  cards: 'grid grid-cols-2 gap-2',
}

function PlayChoices({ options, choiceStyle, prompt, onChoose, overVideo = false }: {
  options: FilmPlayerSnapshot['options']
  choiceStyle: FilmChoiceStyle
  prompt: string | undefined
  onChoose: (edgeId: string) => void
  overVideo?: boolean
}) {
  const { i18n, t } = useTranslation()
  const chinese = i18n.resolvedLanguage?.startsWith('zh')
  const label = overVideo
    ? (chinese ? '片中可选行动' : 'In-video choices')
    : (chinese ? '可选行动' : 'Available choices')
  return (
    <div className="space-y-2">
      {prompt && <p className="text-sm">{prompt}</p>}
      <div role="group" aria-label={label} data-choice-style={choiceStyle} className={choiceLayouts[choiceStyle]}>
        {options.map(({ id, label }, index) => (
          <Button key={id} type="button" variant={choiceStyle === 'subtitle' ? 'ghost' : 'outline'}
            className={cn(
              'h-auto min-h-8 min-w-0 whitespace-normal py-1.5 [overflow-wrap:anywhere]',
              choiceStyle === 'list' && 'justify-start text-left',
              choiceStyle === 'subtitle' && 'text-center text-white hover:bg-white/15 hover:text-white',
              choiceStyle === 'cards' && 'min-h-16 justify-start text-left',
              overVideo && choiceStyle !== 'subtitle' && 'bg-background text-foreground',
            )}
            onClick={() => onChoose(id)}>
            {label.trim() || t('script.playtest.unnamedOption', { number: index + 1 })}
          </Button>
        ))}
      </div>
    </div>
  )
}

function PlayActions({ actions, onTrigger }: {
  actions: readonly FilmAction[]
  onTrigger: (actionId: string) => void
}) {
  const { i18n } = useTranslation()
  const label = i18n.resolvedLanguage?.startsWith('zh') ? '片中动作' : 'In-video actions'
  return (
    <div role="group" aria-label={label} className="flex flex-wrap justify-center gap-1.5">
      {actions.map(({ id, label: actionLabel }) => (
        <Button key={id} type="button" size="sm" variant="secondary" onClick={() => onTrigger(id)}>
          {actionLabel}
        </Button>
      ))}
    </div>
  )
}

function Variables({ label, variables, values, chinese }: {
  label: string
  variables: FilmManifestV1['variables']
  values: FilmPlayerSnapshot['globalValues']
  chinese: boolean
}) {
  if (!variables.length) return null
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      <dl aria-label={label} className="space-y-1 text-xs">
        {variables.map(({ id, name }) => (
          <div key={id} className="flex justify-between gap-3">
            <dt className="min-w-0 break-words">{name}</dt>
            <dd className="shrink-0 tabular-nums">
              {typeof values[id] === 'boolean'
                ? (values[id] ? (chinese ? '是' : 'True') : (chinese ? '否' : 'False'))
                : values[id] ?? '—'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function InteractivePlayPanel({
  view, manifest, blocksForNode, dictionary = emptyDictionary, trial, onChoose, onRestart,
}: InteractivePlayPanelProps) {
  const { i18n, t } = useTranslation()
  const labels = useInteractiveLabels()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const { visitToken, trail, pendingMedia, ending, diagnostic, options } = view
  const current = findFilmNode(manifest, view.current)
  const flow = manifest.flows.find(({ id }) => id === view.current?.flowId)
  const scroller = useRef<HTMLDivElement>(null)
  const { runId, visit } = visitToken ?? {}
  const waitingForVideo = Boolean(pendingMedia)

  useLayoutEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [runId, visit, waitingForVideo])

  return (
    <section aria-label="Play" className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="text-sm font-semibold">Play</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onRestart}>
          <ArrowClockwise aria-hidden />{t('script.playtest.restart')}
        </Button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-auto overscroll-contain p-3">
        {trial && <p className="rounded-lg bg-muted px-2.5 py-2 text-xs text-muted-foreground">{labels.trialNotice}</p>}
        <Variables label={chinese ? '项目全局' : 'Project variables'} variables={manifest.variables} values={view.globalValues} chinese={chinese} />
        {flow && <Variables label={chinese ? `当前流程 · ${flow.name}` : `Current flow · ${flow.name}`}
          variables={flow.variables} values={view.flowValues} chinese={chinese} />}
        {trail.length > 0 && (
          <ol aria-label={chinese ? '已访问场次' : 'Visited scenes'} className="space-y-2">
            {trail.map(({ ref, visit: step }) => {
              const node = findFilmNode(manifest, ref)
              return (
                <li key={step} aria-current={visit === step ? 'step' : undefined}
                  className="space-y-1.5 rounded-lg border bg-card p-2.5 text-xs">
                  <h3 className="break-words font-semibold">{node?.name ?? ref.nodeId}</h3>
                  {blocksForNode(ref).map((block) => (
                    <p key={block.blockId} className={cn(
                      'whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed',
                      block.type === 'sceneHeading' && 'font-semibold text-muted-foreground',
                      block.type === 'characterCue' && 'mt-2 font-medium',
                      block.type === 'parenthetical' && 'text-muted-foreground',
                    )}>
                      {blockText(block, dictionary, chinese ? '已省略' : 'Omitted')}
                    </p>
                  ))}
                  {node?.media && (
                    <p className="text-muted-foreground">
                      {pendingMedia?.visit === step ? (chinese ? '等待视频播放结束' : 'Waiting for video to finish') : (chinese ? '视频已结束' : 'Video finished')}
                    </p>
                  )}
                </li>
              )
            })}
          </ol>
        )}
        {diagnostic && diagnostic.code !== 'missingMediaAsset' && (
          <p className="text-xs text-destructive" role="alert">{diagnostics[diagnostic.code][chinese ? 0 : 1]}</p>
        )}
        {ending && <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium" role="status">
          {chinese ? '结局' : 'Ending'} · {ending}
        </p>}
        {current && visitToken && !pendingMedia && options.length > 0 && (
          <PlayChoices options={options} choiceStyle={current.choiceStyle ?? 'list'} prompt={current.prompt}
            onChoose={(id) => onChoose(id, visitToken)} />
        )}
      </div>
    </section>
  )
}

export function InteractivePlayStage({
  view, node, onCompleteMedia, onMediaTime, onChooseMedia, onTriggerAction,
}: InteractivePlayStageProps) {
  const { i18n } = useTranslation()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const visit = view.visitToken
  const [playerRun, setPlayerRun] = useState(() => ({ id: visit?.runId, version: 0 }))
  if (playerRun.id !== visit?.runId) {
    setPlayerRun({ id: visit?.runId, version: playerRun.version + 1 })
  }
  if (!visit || !node.media) return null

  const mediaRef = node.media.ref
  const pending = view.pendingMedia
  const ticket = mediaRef && pending?.runId === visit.runId && pending.visit === visit.visit
    && pending.mediaRef === mediaRef && pending.ref.flowId === view.current?.flowId && pending.ref.nodeId === node.id
    ? { ...pending, mediaRef }
    : undefined
  return (
    <section aria-label={node.name} className="relative flex size-full min-h-0 items-center justify-center bg-black p-4">
      {mediaRef ? (
        <VideoVisit
          key={`${playerRun.version}:${visit.visit}`}
          name={node.name}
          ticket={ticket}
          onCompleteMedia={onCompleteMedia}
          onMediaTime={onMediaTime}
          onChooseMedia={onChooseMedia}
          onTriggerAction={onTriggerAction}
          chinese={chinese}
          options={view.options}
          actions={view.actions}
          pendingChoice={view.pendingChoice}
          choiceStyle={node.choiceStyle ?? 'list'}
          prompt={node.prompt}
          timed={Boolean(node.choiceWindow)}
        />
      ) : (
        <div role="alert" className="space-y-2 text-center text-sm text-white">
          <p>{diagnostics.missingMediaAsset[chinese ? 0 : 1]}</p>
          <p className="text-white/70">{chinese ? '绑定成片后重新开始 Play。' : 'Attach a video, then restart Play.'}</p>
        </div>
      )}
    </section>
  )
}

type VideoVisitProps = Pick<InteractivePlayStageProps, 'onCompleteMedia' | 'onMediaTime' | 'onChooseMedia' | 'onTriggerAction'> & {
  name: string
  ticket: VideoVisitOptions['ticket'] | undefined
  chinese: boolean
  options: FilmPlayerSnapshot['options']
  actions: FilmPlayerSnapshot['actions']
  pendingChoice: FilmPlayerSnapshot['pendingChoice']
  choiceStyle: FilmChoiceStyle
  prompt: string | undefined
  timed: boolean
}

function VideoVisit(props: VideoVisitProps) {
  const [attempt, setAttempt] = useState(0)
  return <VideoPlayer key={attempt} {...props} onRetry={() => setAttempt((count) => count + 1)} />
}

function VideoPlayer({ name, ticket, onCompleteMedia, onMediaTime, onChooseMedia, onTriggerAction, chinese, onRetry,
  options, actions, pendingChoice, choiceStyle, prompt, timed }: VideoVisitProps & { onRetry: () => void }) {
  const labels = useInteractiveLabels()
  const { assetStore } = useAppRuntime()
  const video = useRef<HTMLVideoElement>(null)
  const binding = useRef<VideoVisitBinding | null>(null)
  const callbacks = useRef({ onCompleteMedia, onMediaTime, onChooseMedia, onTriggerAction })
  const [boundTicket] = useState(() => ticket)
  const [status, setStatus] = useState<VideoVisitStatus>('resolving')

  useLayoutEffect(() => {
    callbacks.current = { onCompleteMedia, onMediaTime, onChooseMedia, onTriggerAction }
  }, [onCompleteMedia, onMediaTime, onChooseMedia, onTriggerAction])

  useLayoutEffect(() => {
    if (!video.current || !boundTicket) return
    const active = bindVideoVisit(video.current, {
      ticket: boundTicket,
      resolveMedia: (ref) => assetStore.url(ref),
      onTime: (visit, time) => callbacks.current.onMediaTime(visit, time),
      onChoose: (id, visit, time) => callbacks.current.onChooseMedia(id, visit, time),
      onAction: (id, visit, time) => callbacks.current.onTriggerAction(id, visit, time),
      onEnded: (visit) => callbacks.current.onCompleteMedia(visit),
      onStatus: setStatus,
    })
    binding.current = active
    return () => {
      binding.current = null
      active.dispose()
    }
  }, [assetStore, boundTicket])

  return (
    <div className="flex size-full min-h-0 flex-col items-center justify-center gap-3">
      <video ref={video} aria-label={name} controls playsInline preload="metadata"
        className="min-h-0 max-w-full flex-1 object-contain" />
      {ticket && (status === 'ready' || status === 'playing')
        && ((timed && (options.length > 0 || pendingChoice)) || actions.length > 0) && (
        <div className="absolute inset-x-4 bottom-14 z-10 mx-auto max-h-[65%] w-fit max-w-[calc(100%-2rem)] overflow-y-auto rounded-xl bg-black/75 p-2.5 text-white shadow-lg backdrop-blur-xl sm:max-w-lg">
          {pendingChoice ? (
            <p role="status" className="text-sm">{labels.selectedChoice}{pendingChoice.label && ` · ${pendingChoice.label}`}</p>
          ) : timed && options.length > 0 ? (
            <PlayChoices options={options} choiceStyle={choiceStyle} prompt={prompt} overVideo
              onChoose={(id) => binding.current?.choose(id)} />
          ) : null}
          {actions.length > 0 && (
            <PlayActions actions={actions} onTrigger={(id) => binding.current?.triggerAction(id)} />
          )}
        </div>
      )}
      {status === 'blocked' && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-white">
          <p role="status">{chinese ? '自动播放已被拦截。' : 'Autoplay was blocked.'}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void binding.current?.play()}>
            {chinese ? '播放视频' : 'Play video'}
          </Button>
        </div>
      )}
      {status === 'failed' && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-white">
          <p role="alert">{chinese ? '无法播放这个视频。请重试，或更换成片后重新开始。' : 'This video could not be played. Retry, or replace it and restart Play.'}</p>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            {chinese ? '重试播放' : 'Retry playback'}
          </Button>
        </div>
      )}
    </div>
  )
}
