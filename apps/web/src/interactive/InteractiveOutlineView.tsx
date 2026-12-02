import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { OutlineMarkdownEditor } from '../outline/OutlineMarkdownEditor.js'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { InteractiveSidebar } from './InteractiveSidebar.js'
import { useInteractiveLabels } from './interactive-labels.js'

export function InteractiveOutlineView({ flowId }: { flowId: string | undefined }) {
  const { dramaId, session } = useAppRuntime()
  const { navigate } = useHashRoute()
  const labels = useInteractiveLabels()
  const [, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((version) => version + 1)), [session])

  const project = session.getInteractiveProject()
  const flow = project?.flows.find(({ id }) => id === flowId) ?? project?.flows[0]
  if (!project || !flow) return null

  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)] max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <InteractiveSidebar project={project} flow={flow} currentNodeId={undefined} mode="outline"
        onFlow={(id) => navigate({ name: 'outline', dramaId, flowId: id })}
        onMode={(mode) => {
          if (mode === 'script') navigate({ name: 'script', dramaId, flowId: flow.id })
          if (mode === 'storyboard') {
            const video = flow.nodes.find(({ media }) => media?.kind === 'video')
            navigate({ name: 'storyboard', dramaId, ...(video
              ? { nodeRef: { flowId: flow.id, nodeId: video.id } }
              : { flowId: flow.id }) })
          }
        }} />
      <div className="outline-page min-h-0 min-w-0 overflow-auto" data-outline-page="" data-testid="interactive-flow-outline">
        <OutlineMarkdownEditor key={flow.id} value={flow.outline ?? ''} sourceMode={false}
          documentTitle={flow.name} label={labels.flowOutline} placeholder={labels.flowOutlinePlaceholder}
          onChange={(outline) => {
            try {
              session.updateInteractiveFlowOutline(flow.id, outline)
            } catch {
              toast.error(labels.operationError)
            }
          }} />
      </div>
    </div>
  )
}
