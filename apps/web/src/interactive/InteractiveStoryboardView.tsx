import { useEffect, useState } from 'react'
import { INTERACTIVE_SCRIPT_ID, isInteractiveSceneNode, type SceneId } from '@dreamloom/script-core'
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
