import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AgentProfileDialog } from './AgentProfileDialog.js'
import { AGENT_AVATAR_IDS, DEFAULT_AGENT_PROFILE } from './profile.js'

test('profile preview and avatar choices cannot be dragged', () => {
  render(<AgentProfileDialog open profile={DEFAULT_AGENT_PROFILE} onOpenChange={() => {}} onSave={async () => {}} />)
  const avatars = screen.getByRole('dialog').querySelectorAll('img')
  expect(avatars).toHaveLength(AGENT_AVATAR_IDS.length + 1)
  for (const avatar of avatars) expect(avatar.draggable).toBe(false)
})

test('profile preview and avatar grid do not use circular image containers', () => {
  render(<AgentProfileDialog open profile={DEFAULT_AGENT_PROFILE} onOpenChange={() => {}} onSave={async () => {}} />)
  const preview = screen.getByTestId('agent-profile-preview')
  expect(preview.parentElement).toHaveAttribute('data-avatar-surface', 'unframed')
  expect(preview.parentElement).not.toHaveClass('rounded-full')
  expect(preview.parentElement).not.toHaveClass('p-8')
  expect(preview).not.toHaveClass('dark:invert')
  expect(preview).toHaveClass('dark:brightness-[0.78]')
})
