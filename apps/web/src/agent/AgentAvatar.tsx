import { cn } from '@/lib/utils'
import type { AgentProfile } from './profile.js'

export function AgentAvatar({ profile, className, testId }: { profile: AgentProfile; className?: string; testId?: string }) {
  return (
    <img
      src={`/agent-avatars/${profile.avatarId}.svg`}
      alt=""
      draggable={false}
      data-testid={testId}
      data-avatar-id={profile.avatarId}
      className={cn('size-full object-contain dark:brightness-[0.78]', className)}
    />
  )
}
