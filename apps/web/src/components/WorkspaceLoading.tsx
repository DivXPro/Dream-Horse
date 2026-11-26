import { useState } from 'react'
import { cn } from '@/lib/utils'
import { AgentAvatar } from '../agent/AgentAvatar.js'
import { AGENT_AVATAR_IDS, DEFAULT_AGENT_PROFILE } from '../agent/profile.js'
import './workspace-loading.css'

export function WorkspaceLoading({ label, className }: { label: string; className?: string }) {
  const [avatarId] = useState(() => {
    const index = Math.floor(Math.random() * AGENT_AVATAR_IDS.length)
    return AGENT_AVATAR_IDS[index] ?? DEFAULT_AGENT_PROFILE.avatarId
  })

  return (
    <div className={cn('grid min-w-0 flex-1 place-items-center bg-background p-4', className)}>
      <div role="status" className="flex flex-col items-center gap-3 text-center">
        <div aria-hidden="true" className="size-24 select-none sm:size-28">
          <AgentAvatar profile={{ ...DEFAULT_AGENT_PROFILE, avatarId }} />
        </div>
        <span aria-hidden="true" className="workspace-loading__word text-[clamp(2.5rem,8vw,4rem)] leading-tight font-semibold tracking-[-0.06em]">
          Loading
        </span>
        <span className="sr-only">{label}</span>
      </div>
    </div>
  )
}
