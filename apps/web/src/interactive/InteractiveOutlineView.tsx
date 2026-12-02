import { useEffect, useState } from 'react'
import { INTERACTIVE_SCRIPT_ID } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { OutlineMarkdownEditor } from '../outline/OutlineMarkdownEditor.js'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { InteractiveSidebar } from './InteractiveSidebar.js'
import { useInteractiveLabels } from './interactive-labels.js'

export function InteractiveOutlineView({ returnFlowId }: { returnFlowId: string | undefined }) {
  const { dramaId, dramaName, session } = useAppRuntime()
  const { navigate } = useHashRoute()
  const labels = useInteractiveLabels()
  const [, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((version) => version + 1)), [session])

  const project = session.getInteractiveProject()
  if (!project) return null
  const flow = project.flows.find(({ id }) => id === returnFlowId) ?? project.flows[0]
  const title = dramaName ?? session.getEpisodeTitle(INTERACTIVE_SCRIPT_ID) ?? labels.projectOutline

  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)] max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <InteractiveSidebar project={project} flow={flow} currentNodeId={undefined} mode="outline"
        onMode={(mode) => {
          if (mode === 'script') navigate({ name: 'script', dramaId, ...(flow && { flowId: flow.id }) })
          if (mode === 'storyboard') {
            const video = flow?.nodes.find(({ media }) => media?.kind === 'video')
            navigate({ name: 'storyboard', dramaId, ...(flow && (video
              ? { nodeRef: { flowId: flow.id, nodeId: video.id } }
              : { flowId: flow.id })) })
          }
        }} />
      <div className="outline-page min-h-0 min-w-0 overflow-auto" data-outline-page="">
        <OutlineMarkdownEditor key={dramaId} value={project.outline ?? ''} sourceMode={false}
          documentTitle={title} label={labels.projectOutline} placeholder={labels.projectOutlinePlaceholder}
          onChange={(outline) => {
            try {
              session.updateInteractiveOutline(outline)
            } catch {
              toast.error(labels.operationError)
            }
          }} />
      </div>
    </div>
  )
}
