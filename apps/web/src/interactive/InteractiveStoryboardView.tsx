import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ListNumbers } from '@phosphor-icons/react'
import { INTERACTIVE_SCRIPT_ID, isInteractiveSceneNode, type SceneId, type Shot } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/i18n/index.js'
import { useHashRoute, type InteractiveNodeRef, type StoryboardTab } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { StoryboardPage } from '../views/StoryboardPage.js'
import { InteractiveSidebar } from './InteractiveSidebar.js'
import { useInteractiveLabels } from './interactive-labels.js'

export function InteractiveStoryboardView({ nodeRef, flowId, sceneId: linkedSceneId, tab = 'canvas' }: {
  nodeRef?: InteractiveNodeRef | undefined
  flowId?: string | undefined
  sceneId?: SceneId | undefined
  tab?: StoryboardTab | undefined
}) {
  const { dramaId, session } = useAppRuntime()
  const { t } = useTranslation()
  const labels = useInteractiveLabels()
  const { navigate } = useHashRoute()
  const [, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((version) => version + 1)), [session])

  const project = session.getInteractiveProject()
  if (!project) return null
  const { flows, entry } = project
  const videos = flows.flatMap((flow) => flow.nodes
    .filter(isInteractiveSceneNode)
    .filter(({ media }) => media?.kind === 'video')
    .map((node) => ({ flow, node })))
  const initial = videos.find(({ flow, node }) => entry?.flowId === flow.id && entry.nodeId === node.id) ?? videos[0]
  const owners = nodeRef ? flows.filter(({ nodes }) => nodes.some(({ id }) => id === nodeRef.nodeId)) : []
  const requestedFlow = owners.find(({ id }) => id === nodeRef?.flowId) ?? (owners.length === 1 ? owners[0] : undefined)
  const linked = linkedSceneId ? videos.find(({ node }) => node.sceneId === linkedSceneId)
    : flowId ? videos.find(({ flow }) => flow.id === flowId) : initial
  const flow = nodeRef ? requestedFlow : linked?.flow ?? flows.find(({ id }) => id === flowId) ?? flows[0]
  const node = nodeRef ? flow?.nodes.find(({ id }) => id === nodeRef.nodeId) : linked?.node
  const activeRef = flow && node ? { flowId: flow.id, nodeId: node.id } : nodeRef
  const flowVideos = flow?.nodes.filter(isInteractiveSceneNode).filter(({ media, sceneId }) =>
    media?.kind === 'video' && session.getScene(sceneId)?.episodeId === INTERACTIVE_SCRIPT_ID) ?? []
  const scene = flowVideos.find(({ id }) => id === node?.id)
  const shots = scene ? session.getShotsByScene(scene.sceneId) : []

  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)] max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <InteractiveSidebar project={project} flow={flow} currentNodeId={node?.id} mode="storyboard"
        onMode={(mode) => {
          if (mode === 'outline') navigate({ name: 'outline', dramaId, ...(flow && { flowId: flow.id }) })
          if (mode === 'script') navigate({ name: 'script', dramaId, ...(activeRef
            ? { nodeRef: activeRef } : flow ? { flowId: flow.id } : {}) })
        }}
        onFlow={(id) => {
          if (id === flow?.id) return
          const target = videos.find(({ flow }) => flow.id === id)
          if (target) navigate({ name: 'storyboard', dramaId, nodeRef: { flowId: id, nodeId: target.node.id } })
        }}
        onNode={(ref) => navigate({ name: 'storyboard', dramaId, nodeRef: ref })} />
      <div className="min-h-0 min-w-0">
        {flow && scene ? (
          <StoryboardPage episodeId={INTERACTIVE_SCRIPT_ID} scope={{
            tab,
            sceneId: scene.sceneId,
            sceneTitles: new Map(flowVideos.map(({ sceneId, name }) => [sceneId, name])),
            canvasActions: shots.length > 1
              ? <ShotOrderMenu shots={shots} onMove={(shotId, direction) => session.moveShot(shotId, direction)} />
              : undefined,
            onNavigate: (nextTab, nextSceneId) => {
              const target = flowVideos.find(({ sceneId }) => sceneId === nextSceneId)
              if (!target) return
              navigate({ name: 'storyboard', dramaId, tab: nextTab, nodeRef: { flowId: flow.id, nodeId: target.id } })
            },
          }} />
        ) : (
          <p role="status" className="grid h-full place-items-center p-4 text-center text-sm text-muted-foreground">
            {nodeRef || linkedSceneId ? t('agent.resources.unavailable') : labels.storyboardNeedsVideo}
          </p>
        )}
      </div>
    </div>
  )
}

function ShotOrderMenu({ shots, onMove }: {
  shots: Shot[]
  onMove(shotId: Shot['id'], direction: 'up' | 'down'): void
}) {
  const { i18n, t } = useTranslation()
  const chinese = i18n.resolvedLanguage === 'zh-CN'
  const title = chinese ? '镜头顺序' : 'Shot order'
  const earlier = chinese ? '上移' : 'Move earlier'
  const later = chinese ? '下移' : 'Move later'

  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" />}>
        <ListNumbers aria-hidden="true" data-icon="inline-start" />
        {title}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2 p-3">
        <PopoverTitle>{title}</PopoverTitle>
        <ol className="max-h-64 space-y-1 overflow-y-auto">
          {shots.map((shot, index) => {
            const label = t('agent.resources.shotLabel', { order: index + 1 })
            return (
              <li key={shot.id} className="flex min-w-0 items-center gap-2 rounded-md px-2 text-sm">
                <span className="shrink-0 font-medium">{label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{shot.description}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${label} · ${earlier}`}
                  title={earlier}
                  disabled={index === 0}
                  onClick={() => onMove(shot.id, 'up')}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${label} · ${later}`}
                  title={later}
                  disabled={index === shots.length - 1}
                  onClick={() => onMove(shot.id, 'down')}
                >
                  <ArrowDown />
                </Button>
              </li>
            )
          })}
        </ol>
      </PopoverContent>
    </Popover>
  )
}
