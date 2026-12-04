import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import catalogData from '../../interaction-assets/catalog.json'
import { InteractivePluginSettings } from './InteractivePluginSettings.js'
import { createInteractionCatalog } from './interaction-catalog.js'

const choices = [
  { id: 'answer-call', label: '接通来电', followUp: { timeoutMs: 6000, defaultOptionId: 'silence', options: [{ id: 'silence', label: '沉默' }] } },
  { id: 'decline-call', label: '挂断来电' },
]

afterEach(() => vi.unstubAllGlobals())

describe('InteractivePluginSettings', () => {
  it('edits a selected release directly and reports validity without saving to the node', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const [definition] = await createInteractionCatalog(window).pluginCatalog.listComponents()
    const onChange = vi.fn()
    const onDraftChange = vi.fn()
    render(<InteractivePluginSettings locked definition={definition} template="choice-with-follow-up" choices={choices}
      value={undefined} onChange={onChange} onDraftChange={onDraftChange} />)

    const name = screen.getByRole('textbox', { name: '来电人' })
    expect(name).toHaveValue('林遥')
    expect(screen.queryByRole('combobox', { name: '选择呈现组件' })).toBeNull()
    expect(screen.queryByText('旧版组件配置')).toBeNull()
    expect(screen.queryByRole('button', { name: '保存组件' })).toBeNull()
    expect(onDraftChange).toHaveBeenLastCalledWith({
      id: 'incoming-call-3d', version: '1.1.0', config: { callerName: '林遥', avatarText: '遥' }, slotBindings: {},
    }, false)
    fireEvent.change(name, { target: { value: '顾宁' } })
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({
      config: { callerName: '顾宁', avatarText: '遥' },
    }), false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('selects a catalog version, edits its schema fields and saves distinct matching choice slots', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(catalogData))
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<InteractivePluginSettings template="choice-with-follow-up" choices={choices} value={undefined} onChange={onChange} />)

    const choose = async (trigger: HTMLElement, label: string) => {
      fireEvent.keyDown(trigger, { key: 'ArrowDown' })
      await user.click(await screen.findByRole('option', { name: label }))
    }
    const picker = await screen.findByRole('combobox', { name: '选择呈现组件' })
    await choose(picker, '3D 来电 · 1.1.0')
    const name = screen.getByRole('textbox', { name: '来电人' })
    expect(name).toHaveValue('林遥')
    expect(fetch).toHaveBeenCalledTimes(1)

    const save = screen.getByRole('button', { name: '保存组件' })
    expect(save).toBeDisabled()
    const bindings = within(screen.getByRole('group', { name: '组件选项绑定' }))
    await choose(bindings.getByRole('combobox', { name: '接听' }), '接通来电')
    await choose(bindings.getByRole('combobox', { name: '拒接' }), '挂断来电')

    fireEvent.change(name, { target: { value: '' } })
    expect(save).toBeDisabled()
    fireEvent.change(name, { target: { value: '顾宁' } })
    fireEvent.click(save)
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      id: 'incoming-call-3d', version: '1.1.0',
      config: { callerName: '顾宁', avatarText: '遥' },
      slotBindings: { answer: 'answer-call', decline: 'decline-call' },
    })
  })

  it('keeps an outdated binding visible and disallows saving until it is repaired', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const onChange = vi.fn()
    render(<InteractivePluginSettings template="choice-with-follow-up" choices={choices} onChange={onChange}
      value={{
        id: 'incoming-call-3d', version: '1.1.0', config: { callerName: '顾宁', avatarText: '遥' },
        slotBindings: { answer: 'decline-call', decline: 'decline-call' },
      }} />)

    expect(await screen.findByRole('textbox', { name: '来电人' })).toHaveValue('顾宁')
    expect(screen.getByRole('combobox', { name: '接听' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('combobox', { name: '拒接' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: '保存组件' })).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
  })

})
