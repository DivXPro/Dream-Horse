import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { AgentProfileDialog } from './AgentProfileDialog.js'
import { DEFAULT_AGENT_PROFILE } from './profile.js'

afterEach(cleanup)
beforeEach(async () => { localStorage.clear(); localStorage.setItem('dreamloom-language', 'zh-CN'); await initI18n() })

describe('AgentProfileDialog', () => {
  test('selects a built-in avatar and saves the edited name on completion', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<AgentProfileDialog open profile={DEFAULT_AGENT_PROFILE} onOpenChange={() => {}} onSave={onSave} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Agent 名称' }), { target: { value: '小织' } })
    fireEvent.click(screen.getByRole('button', { name: '选择头像 13' }))
    expect(screen.getByTestId('agent-profile-preview')).toHaveAttribute('data-avatar-id', 'agent-13')
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: '小织', avatarId: 'agent-13' }))
  })

  test('reset changes the draft without saving', () => {
    const onSave = vi.fn()
    render(<AgentProfileDialog open profile={{ name: '旧名字', avatarId: 'agent-13' }} onOpenChange={() => {}} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: '重置' }))
    expect(screen.getByRole('textbox', { name: 'Agent 名称' })).toHaveValue(DEFAULT_AGENT_PROFILE.name)
    expect(screen.getByTestId('agent-profile-preview')).toHaveAttribute('data-avatar-id', DEFAULT_AGENT_PROFILE.avatarId)
    expect(onSave).not.toHaveBeenCalled()
  })

  test('cancel discards draft changes without saving', () => {
    const onSave = vi.fn()
    const onOpenChange = vi.fn()
    render(<AgentProfileDialog open profile={{ name: '旧名字', avatarId: 'agent-13' }} onOpenChange={onOpenChange} onSave={onSave} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Agent 名称' }), { target: { value: '临时名字' } })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
    expect(onSave).not.toHaveBeenCalled()
  })

  test('keeps the dialog open when saving fails', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('offline'))
    const onOpenChange = vi.fn()
    render(<AgentProfileDialog open profile={DEFAULT_AGENT_PROFILE} onOpenChange={onOpenChange} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '完成' })).toBeEnabled()
  })
})
