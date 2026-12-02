import type { MouseEvent, ReactNode } from 'react'
import { ArrowUpRight, DotsThree, FilmStrip, Flag, NotePencil, Play, Trash, TreeStructure } from '@phosphor-icons/react'
import type { InteractiveFlow, InteractiveProject, NodeRef } from '@dreamloom/script-core'
import { HookSidebar, HoverScrollText } from '@dreamloom/script-react'
import { SegmentedTabs } from '@/components/SegmentedTabs'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { useInteractiveLabels } from './interactive-labels.js'

const scrollClass = 'min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
const rowClass = 'flex w-full min-w-0 items-center gap-2 rounded-lg py-1.5 pr-2 pl-5 text-left text-sm font-normal text-muted-foreground transition-colors duration-150 hover:text-foreground aria-current:text-foreground motion-reduce:transition-none'

type WritingMode = 'outline' | 'script' | 'storyboard'

export function InteractiveSidebar({
  project, flow, currentNodeId, locked = false, addFlow, onFlow, onDeleteFlow, onNode, onNodeMenu, mode, onMode,
}: {
  project: InteractiveProject
  flow: InteractiveFlow | undefined
  currentNodeId: string | undefined
  locked?: boolean
  addFlow?: ReactNode
  onFlow?: (id: string) => void
  onDeleteFlow?: (id: string) => void
  onNode?: (ref: NodeRef) => void
  onNodeMenu?: (event: MouseEvent, ref: NodeRef) => void
  mode: WritingMode
  onMode: (mode: WritingMode) => void
}) {
  const labels = useInteractiveLabels()
  const { t } = useTranslation()
  const outline = mode === 'outline'
  const storyboard = mode === 'storyboard'
  const flows = storyboard
    ? project.flows.filter((item) => item.id === flow?.id || item.nodes.some(({ media }) => media?.kind === 'video'))
    : project.flows
  const nodes = flow?.nodes.map((node, index) => ({ node, number: index + 1, ref: { flowId: flow.id, nodeId: node.id } }))
    .filter(({ node }) => !storyboard || node.media?.kind === 'video') ?? []
  return (
    <aside aria-label={outline ? t('script.view.writingMode') : labels.flow} className={cn(
      'flex min-h-0 min-w-0 flex-col border-r border-border bg-sidebar backdrop-blur-xl max-md:border-r-0 max-md:border-b',
      outline ? 'max-md:pb-2' : 'max-md:h-52',
    )}>
      <nav aria-label={t('script.view.writingMode')} className="shrink-0 px-2 pt-2" data-testid="script-subnav">
        <SegmentedTabs compact listClassName="w-full min-w-0" triggerClassName="font-normal"
          value={mode} onChange={onMode}
          options={[
            { key: 'outline', label: t('script.view.outline'), icon: TreeStructure },
            { key: 'script', label: t('script.view.script'), icon: NotePencil },
            { key: 'storyboard', label: t('script.view.storyboard'), icon: FilmStrip },
          ]} />
      </nav>
      {!outline && onFlow && (flows.length > 0 || addFlow) && (
        <section className="flex min-h-0 max-h-[45%] shrink-0 flex-col border-b border-border px-2 py-2">
          <div className="flex h-8 shrink-0 items-start justify-between pl-0.5">
            <h2 className="text-sm font-medium text-muted-foreground">{labels.flow}</h2>
            {addFlow}
          </div>
          <nav aria-label={labels.flow} className={scrollClass}>
            <HookSidebar activeIndex={flows.findIndex(({ id }) => id === flow?.id)}>
              <ul className="flex flex-col gap-0.5">
                {flows.map((item) => (
                  <li key={item.id} data-hook-sidebar-item="" className="flex items-center">
                    <button type="button" className={cn(rowClass, 'flex-1')} disabled={locked}
                      aria-current={item.id === flow?.id ? 'page' : undefined} onClick={() => onFlow(item.id)}>
                      <span className="min-w-0 flex-1"><HoverScrollText>{item.name}</HoverScrollText></span>
                    </button>
                    {onDeleteFlow && !locked && (
                      <DropdownMenu>
                        <DropdownMenuTrigger render={
                          <Button type="button" variant="ghost" size="icon-sm" className="size-7 shrink-0 text-muted-foreground"
                            aria-label={`${labels.flowActions} · ${item.name}`} title={labels.flowActions}>
                            <DotsThree weight="bold" />
                          </Button>
                        } />
                        <DropdownMenuContent align="end" className="w-auto">
                          <DropdownMenuItem className="text-destructive focus:text-destructive focus:**:text-destructive"
                            onClick={() => onDeleteFlow(item.id)}>
                            <Trash />{labels.deleteFlow}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                ))}
              </ul>
            </HookSidebar>
          </nav>
        </section>
      )}
      {flow && !outline && (
        <section className="flex min-h-0 flex-1 flex-col px-2 py-2">
          <h2 className="h-8 shrink-0 pl-0.5 text-sm font-medium text-muted-foreground">{labels.scenes}</h2>
          <nav aria-label={labels.scenes} className={scrollClass}>
            <HookSidebar activeIndex={nodes.findIndex(({ node }) => node.id === currentNodeId)}>
              <ul className="flex flex-col gap-1">
                {nodes.map(({ node, number, ref }) => (
                  <li key={node.id} data-hook-sidebar-item="">
                    <button type="button" disabled={locked} className={rowClass}
                      aria-current={currentNodeId === node.id ? 'true' : undefined}
                      aria-haspopup={locked || !onNodeMenu ? undefined : 'menu'} aria-keyshortcuts={locked || !onNodeMenu ? undefined : 'Shift+F10'}
                      onClick={() => onNode?.(ref)}
                      onContextMenu={onNodeMenu ? (event) => onNodeMenu(event, ref) : undefined}>
                      <span className="min-w-0 flex-1">
                        <HoverScrollText>
                          <span className="text-xs text-muted-foreground/70 tabular-nums">{number}.</span>{' '}{node.name}
                        </HoverScrollText>
                      </span>
                      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground">
                        {node.jumpTarget && <ArrowUpRight className="size-3.5" aria-label={labels.jumpNode} />}
                        {node.media?.kind === 'video' && <FilmStrip className="size-3.5" aria-label={labels.video} />}
                        {project.entry?.flowId === flow.id && project.entry.nodeId === node.id && <Play className="size-3" aria-label={labels.projectEntry} />}
                        {node.ending && <Flag className="size-3.5" aria-label={labels.ending} />}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </HookSidebar>
          </nav>
        </section>
      )}
    </aside>
  )
}
