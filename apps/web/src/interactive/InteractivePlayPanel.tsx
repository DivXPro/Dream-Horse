import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  createMemoryEntityDictionary,
  displayBlockText,
  renderTransitionText,
} from '@dreamloom/script-core'
import type { EntityDictionary, NodeRef, ScriptNode } from '@dreamloom/script-core'
import type {
  FilmChoiceStyle,
  FilmManifest,
  FilmPlayerSnapshot,
  VisitToken,
} from '@dreamloom/wrangler'
import { createFilmPlayerView } from '@dreamloom/wrangler-player'
import type { FilmPlayerLabels, FilmPlayerView, FilmPlayerViewState } from '@dreamloom/wrangler-player'
import '@dreamloom/wrangler-player/style.css'
import { ArrowClockwise } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { findFilmNode, type FilmPlaybackDraft } from './film-playback.js'
import { createPlaybackPluginCatalog } from './interaction-catalog.js'
import { useInteractiveLabels } from './interactive-labels.js'
import { interactiveVideoUrl } from './interactive-video-source.js'

export type InteractivePlayPanelProps = FilmPlaybackDraft & {
  view: FilmPlayerSnapshot
  dictionary?: EntityDictionary
  trial?: boolean
  pluginIssue?: FilmPlayerViewState['pluginIssue']
  onChoose: (edgeId: string, visit: VisitToken) => void
  onRestart: () => void
}

export type InteractivePlayStageProps = {
  manifest: FilmManifest
  startAt: NodeRef
  playerRef: RefObject<FilmPlayerView | null>
  onState: (state: FilmPlayerViewState) => void
  visible: boolean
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
  invalidEffect: ['无法应用变量更新。', 'A variable update failed.'],
} satisfies Record<NonNullable<FilmPlayerSnapshot['diagnostic']>['code'], readonly [string, string]>

const pluginDiagnostics = {
  'not-found': ['插件目录中没有此版本。', 'This version is missing from the plugin catalog.'],
  'untrusted-url': ['插件资源地址不受信任。', 'The plugin resource URL is untrusted.'],
  'load-failed': ['无法加载插件。', 'The plugin failed to load.'],
  'incompatible': ['插件 API 版本不兼容。', 'The plugin API version is incompatible.'],
  'invalid-config': ['插件配置无效。', 'The plugin configuration is invalid.'],
  'renderer-failed': ['插件渲染失败。', 'The plugin failed to render.'],
  'not-ready': ['交互开始时插件尚未就绪。', 'The plugin was still loading when the interaction opened.'],
  'runtime-unavailable': ['插件依赖的运行时不可用。', 'A runtime required by the plugin is unavailable.'],
  'unsupported-template': ['交互组件不支持此节点的模板。', 'The renderer does not support this interaction template.'],
} satisfies Record<NonNullable<FilmPlayerViewState['pluginIssue']>['code'], readonly [string, string]>

const choiceLayouts = {
  list: 'grid gap-1.5',
  subtitle: 'grid gap-1 rounded-lg bg-zinc-900 p-2 text-white',
  cards: 'grid grid-cols-2 gap-2',
}

function PlayChoices({ options, choiceStyle, prompt, onChoose }: {
  options: FilmPlayerSnapshot['options']
  choiceStyle: FilmChoiceStyle
  prompt: string | undefined
  onChoose: (edgeId: string) => void
}) {
  const { i18n, t } = useTranslation()
  const chinese = i18n.resolvedLanguage?.startsWith('zh')
  const label = chinese ? '可选行动' : 'Available choices'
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
            )}
            onClick={() => onChoose(id)}>
            {label.trim() || t('script.playtest.unnamedOption', { number: index + 1 })}
          </Button>
        ))}
      </div>
    </div>
  )
}

function Variables({ label, variables, values, chinese }: {
  label: string
  variables: FilmManifest['variables']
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
  view, manifest, blocksForNode, dictionary = emptyDictionary, trial, pluginIssue, onChoose, onRestart,
}: InteractivePlayPanelProps) {
  const { i18n, t } = useTranslation()
  const labels = useInteractiveLabels()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const { visitToken, trail, pendingMedia, mediaEnded, ending, finished, diagnostic, options } = view
  const current = findFilmNode(manifest, view.current)
  const flow = manifest.flows.find(({ id }) => id === view.current?.flowId)
  const scroller = useRef<HTMLDivElement>(null)
  const { runId, visit } = visitToken ?? {}
  const mediaPending = Boolean(pendingMedia)
  const waitingLabel = mediaEnded ? labels.awaitingInteraction : chinese ? '等待视频播放结束' : 'Waiting for video to finish'

  useLayoutEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [runId, visit, mediaPending])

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
                      {pendingMedia?.visit === step ? waitingLabel : (chinese ? '视频已结束' : 'Video finished')}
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
        {pluginIssue && (
          <p className="text-xs text-destructive" role="alert">
            {pluginIssue.ref.id}@{pluginIssue.ref.version} · {pluginDiagnostics[pluginIssue.code][chinese ? 0 : 1]}
          </p>
        )}
        {(ending || finished) && <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium" role="status">
          {ending ? `${chinese ? '结局' : 'Ending'} · ${ending}` : chinese ? '播放结束' : 'Playback ended'}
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
  manifest, startAt, playerRef, onState, visible,
}: InteractivePlayStageProps) {
  const { i18n, t } = useTranslation()
  const interactiveLabels = useInteractiveLabels()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const { assetStore } = useAppRuntime()
  const container = useRef<HTMLDivElement>(null)
  const [labels] = useState<Partial<FilmPlayerLabels>>(() => ({
    start: interactiveLabels.play,
    play: chinese ? '播放视频' : 'Play video',
    pause: chinese ? '暂停' : 'Pause',
    retry: chinese ? '重试播放' : 'Retry playback',
    choices: chinese ? '片中可选行动' : 'In-video choices',
    followUpChoices: interactiveLabels.followUp,
    actions: chinese ? '片中动作' : 'In-video actions',
    unnamedChoice: (number) => t('script.playtest.unnamedOption', { number }),
    selectedChoice: (label) => label ? `${interactiveLabels.selectedChoice} · ${label}` : interactiveLabels.selectedChoice,
    mediaFailed: chinese ? '无法播放这个视频。请重试，或更换成片后重新开始。' : 'This video could not be played. Retry, or replace it and restart Play.',
    autoplayBlocked: chinese ? '自动播放已被拦截。' : 'Autoplay was blocked.',
    diagnostic: (code) => diagnostics[code][chinese ? 0 : 1],
  }))

  useLayoutEffect(() => {
    if (!container.current) return
    const player = createFilmPlayerView({
      container: container.current,
      manifest,
      startAt,
      resolveMedia: (ref) => interactiveVideoUrl(ref, assetStore),
      waitForPluginBeforeMedia: true,
      postClipChoices: 'external',
      labels,
      pluginCatalog: createPlaybackPluginCatalog(window),
    })
    playerRef.current = player
    const unsubscribe = player.subscribe(onState)
    player.start()
    return () => {
      playerRef.current = null
      unsubscribe()
      player.dispose()
    }
  }, [assetStore, labels, manifest, onState, playerRef, startAt])

  return <div hidden={!visible} className="absolute inset-0 z-10 bg-black pb-16">
    <div ref={container} className="size-full min-h-0 min-w-0 [container-type:size] [--wrangler-stage-height-limit:max(0px,calc(100cqh_-_4rem))] [--wrangler-control-color:white] [&>.wrangler-player]:h-full [&_.wrangler-controls]:px-3" />
  </div>
}
