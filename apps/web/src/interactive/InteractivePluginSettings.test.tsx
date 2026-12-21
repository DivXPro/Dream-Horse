import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCallback, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InteractivePluginRef } from '@dreamloom/script-core'
import catalogData from '../../interaction-assets/catalog.json'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import { createInteractivePluginDraft, InteractivePluginSettings } from './InteractivePluginSettings.js'
import { createInteractionCatalog } from './interaction-catalog.js'

const choices = [
  { id: 'answer-call', label: '接通来电', followUp: { timeoutMs: 6000, defaultOptionId: 'silence', options: [{ id: 'silence', label: '沉默' }] } },
  { id: 'decline-call', label: '挂断来电' },
]

afterEach(() => {
  vi.unstubAllGlobals()
})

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

  it('edits a plugin declared only in a remote catalog at runtime', async () => {
    const runtimeRef = { id: 'runtime-riddle', version: '2.3.0' }
    const fetch = vi.fn().mockResolvedValue(Response.json({
      schemaVersion: 1,
      plugins: [{
        ...runtimeRef,
        moduleUrl: './riddle.mjs',
        authoring: {
          schemaVersion: 1,
          name: '远程谜题',
          templates: ['unlock'],
          paramsSchema: {
            type: 'object',
            properties: { clue: { type: 'string', pattern: '\\S' } },
            required: ['clue'],
            additionalProperties: false,
          },
          uiSchema: { fields: { '/clue': { label: '谜题线索' } } },
          defaultConfig: { clue: '第一条线索' },
          preview: { manifestUrl: './preview.json', startAt: { flowId: 'demo', nodeId: 'unlock' }, media: {} },
        },
      }],
    }))
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<InteractivePluginSettings template="unlock" choices={[]} value={undefined} onChange={onChange} />)

    const picker = await screen.findByRole('combobox', { name: '选择呈现组件' })
    fireEvent.keyDown(picker, { key: 'ArrowDown' })
    await user.click(await screen.findByRole('option', { name: '远程谜题 · 2.3.0' }))
    const clue = screen.getByRole('textbox', { name: '谜题线索' })
    const save = screen.getByRole('button', { name: '保存组件' })
    expect(clue).toHaveValue('第一条线索')

    fireEvent.change(clue, { target: { value: '   ' } })
    expect(clue).toHaveAttribute('aria-invalid', 'true')
    expect(save).toBeDisabled()
    fireEvent.change(clue, { target: { value: '第二条线索' } })
    await user.click(save)

    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...runtimeRef, config: { clue: '第二条线索' } })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/api/interaction-plugins/catalog.json'), expect.any(Object))
  })

  it('reports normalized saved paths on mount and only emits again when the config changes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const [, definition] = await createInteractionCatalog(window).pluginCatalog.listComponents()
    const onDraftChange = vi.fn()
    const value: InteractivePluginRef = {
      id: 'incoming-call-3d', version: '1.2.0', config: { callerName: '林遥', avatarText: '遥' },
      pathBindings: {
        answer: {
          label: '接听',
          responses: [
            { id: 'parking', label: '旧名称' },
            { id: 'stay', label: '留在这里' },
          ],
        },
        'answer/parking': { label: '旧名称', edgeId: 'parking' },
        'answer/stay': { label: '留在这里', edgeId: 'stay' },
        decline: { label: '拒接', edgeId: 'decline' },
      },
    }
    function Parent() {
      const [, setDraft] = useState<InteractivePluginRef>()
      const report = useCallback((draft: InteractivePluginRef | undefined, valid: boolean) => {
        setDraft(draft)
        onDraftChange(draft, valid)
      }, [])
      return <InteractivePluginSettings locked definition={definition} template="path-choice"
        choices={[{ id: 'parking', label: 'Parking' }, { id: 'stay', label: 'Stay' }, { id: 'decline', label: 'Decline' }]}
        value={value} onChange={vi.fn()} onDraftChange={report} />
    }
    render(<AppRuntimeContext.Provider value={{ assetStore: {} } as AppRuntime}><Parent /></AppRuntimeContext.Provider>)

    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({
      ...value,
      pathBindings: {
        answer: {
          label: '接听',
          responses: [
            { id: 'parking', label: '旧名称' },
            { id: 'stay', label: '留在这里' },
          ],
        },
        'answer/parking': { label: '旧名称', edgeId: 'parking' },
        'answer/stay': { label: '留在这里', edgeId: 'stay' },
        decline: { label: '拒接', edgeId: 'decline' },
      },
    }, true)
    fireEvent.change(screen.getByRole('textbox', { name: '来电人' }), { target: { value: '' } })
    expect(onDraftChange).toHaveBeenCalledTimes(2)
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ config: { callerName: '', avatarText: '遥' } }), false)
  })

  it('opens one pinned path at a time and keeps edits when switching paths', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const [, definition] = await createInteractionCatalog(window).pluginCatalog.listComponents()
    if (!definition) throw new Error('Missing path-choice release')
    const user = userEvent.setup()
    const onDraftChange = vi.fn()
    render(<AppRuntimeContext.Provider value={{ assetStore: {} } as AppRuntime}>
      <InteractivePluginSettings locked definition={definition} template="path-choice"
        choices={[{ id: 'parking', label: '去停车场' }]} value={undefined} onChange={vi.fn()} onDraftChange={onDraftChange} />
    </AppRuntimeContext.Provider>)

    const paths = within(screen.getByRole('group', { name: '组件路径绑定' }))
    const answer = paths.getByRole('button', { name: '接听' })
    expect(answer).toHaveAttribute('aria-expanded', 'true')
    expect(paths.queryByRole('combobox')).toBeNull()
    expect(paths.queryByRole('button', { name: '去停车场' })).toBeNull()

    const answerPanel = within(paths.getByRole('group', { name: '接听' }))
    await user.click(answerPanel.getByRole('button', { name: '添加回应' }))
    fireEvent.change(answerPanel.getByRole('textbox', { name: '回应 1 文案' }), { target: { value: '去停车场' } })
    const parking = paths.getByRole('button', { name: '去停车场' })
    expect(parking).toHaveAttribute('aria-expanded', 'false')
    await user.click(parking)
    expect(answer).toHaveAttribute('aria-expanded', 'false')
    const group = paths.getByRole('group', { name: '去停车场' })
    expect(parking).toHaveAttribute('aria-controls', group.id)
    fireEvent.keyDown(within(group).getByRole('combobox', { name: '去停车场' }), { key: 'ArrowDown' })
    await user.click(await screen.findByRole('option', { name: '去停车场' }))
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({
      pathBindings: expect.objectContaining({
        answer: expect.objectContaining({
          responses: [{ id: 'response-1', label: '去停车场' }],
        }),
        'answer/response-1': { label: '去停车场', edgeId: 'parking' },
      }),
    }), false)

    const reports = onDraftChange.mock.calls.length
    await user.click(answer)
    expect(answer).toHaveAttribute('aria-expanded', 'true')
    await user.click(parking)
    expect(answer).toHaveAttribute('aria-expanded', 'false')
    const reopened = paths.getByRole('group', { name: '去停车场' })
    expect(within(reopened).getByRole('combobox', { name: '去停车场' })).toHaveTextContent('去停车场')
    expect(onDraftChange).toHaveBeenCalledTimes(reports)
  })

  it('removes a dynamic response together with its binding', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const [, definition] = await createInteractionCatalog(window).pluginCatalog.listComponents()
    if (!definition) throw new Error('Missing path-choice release')
    const user = userEvent.setup()
    const onDraftChange = vi.fn()
    render(<AppRuntimeContext.Provider value={{ assetStore: {} } as AppRuntime}>
      <InteractivePluginSettings locked definition={definition} template="path-choice"
        choices={[{ id: 'parking', label: '去停车场' }]} value={undefined} onChange={vi.fn()} onDraftChange={onDraftChange} />
    </AppRuntimeContext.Provider>)

    const paths = within(screen.getByRole('group', { name: '组件路径绑定' }))
    const answer = within(paths.getByRole('group', { name: '接听' }))
    await user.click(answer.getByRole('button', { name: '添加回应' }))
    await user.click(answer.getByRole('button', { name: '添加回应' }))
    fireEvent.change(answer.getByRole('textbox', { name: '回应 2 文案' }), { target: { value: '留在这里' } })
    expect(paths.getByRole('button', { name: '留在这里' })).toBeInTheDocument()
    await user.click(answer.getByRole('button', { name: '移除回应 1' }))
    expect(paths.getByRole('button', { name: '留在这里' })).toBeInTheDocument()
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({
      pathBindings: expect.objectContaining({
        answer: expect.objectContaining({ responses: [{ id: 'response-2', label: '留在这里' }] }),
        'answer/response-2': { label: '留在这里' },
      }),
    }), false)
    expect(onDraftChange.mock.lastCall?.[0]?.pathBindings).not.toHaveProperty('answer/response-1')
  })

  it('keeps the identity and bindings of an unavailable pinned release during legacy edits', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const value = {
      id: 'retired-phone', version: '1.0.0', config: { count: 1 },
      pathBindings: { decline: { label: 'Decline', edgeId: 'decline-call' } },
    }
    const onDraftChange = vi.fn()
    render(<InteractivePluginSettings locked template="path-choice" choices={choices}
      value={value} onChange={vi.fn()} onDraftChange={onDraftChange} />)

    const config = await screen.findByRole('textbox', { name: '呈现配置（JSON）' })
    expect(screen.getByRole('textbox', { name: '组件 ID' })).toHaveAttribute('readonly')
    expect(screen.queryByRole('combobox', { name: '选择呈现组件' })).toBeNull()
    expect(onDraftChange).toHaveBeenLastCalledWith(value, true)
    fireEvent.change(config, { target: { value: '[' } })
    expect(onDraftChange).toHaveBeenLastCalledWith(undefined, false)
    fireEvent.change(config, { target: { value: '{"count":2}' } })
    expect(onDraftChange).toHaveBeenLastCalledWith({ ...value, config: { count: 2 } }, true)
  })

  it('creates a path draft with defaults and retains only compatible previous bindings', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const [, definition] = await createInteractionCatalog(window).pluginCatalog.listComponents()
    if (!definition) throw new Error('Missing path-choice release')
    expect(createInteractivePluginDraft(definition, {
      id: 'incoming-call-3d', version: '1.1.0', config: { callerName: '顾宁', avatarText: '' },
      pathBindings: {
        answer: { label: 'Answer', edgeId: 'old-edge', audioRef: 'intro' },
        'answer/parking': { label: 'Parking', edgeId: 'parking' },
        retired: { label: 'Retired', edgeId: 'unused' },
      },
      slotBindings: { answer: 'old-edge' },
    })).toEqual({
      id: 'incoming-call-3d', version: '1.2.0', config: { callerName: '顾宁', avatarText: '遥' },
      pathBindings: {
        answer: {
          label: '接听',
          audioRef: 'intro',
          responses: [{ id: 'parking', label: 'Parking' }],
        },
        'answer/parking': { label: 'Parking', edgeId: 'parking' },
        decline: { label: '拒接' },
      },
    })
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

  it('maps only the phone leaf paths to flat edges and saves an effect on the answer step', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const onChange = vi.fn()
    const user = userEvent.setup()
    const edges = [
      { id: 'to-parking', label: '去停车场' },
      { id: 'to-stay', label: '留在这里' },
      { id: 'to-decline', label: '挂断来电' },
    ]
    render(<AppRuntimeContext.Provider value={{ assetStore: {} } as AppRuntime}>
      <InteractivePluginSettings template="path-choice" choices={edges} value={undefined} onChange={onChange}
        variables={{ global: [{ id: 'answered', type: 'boolean', name: '已接听', initial: false }], local: [] }} />
    </AppRuntimeContext.Provider>)

    const choose = async (trigger: HTMLElement, label: string) => {
      fireEvent.keyDown(trigger, { key: 'ArrowDown' })
      await user.click(await screen.findByRole('option', { name: label }))
    }
    await choose(await screen.findByRole('combobox', { name: '选择呈现组件' }), '3D 来电 · 1.2.0')
    const group = within(screen.getByRole('group', { name: '组件路径绑定' }))
    const answer = within(group.getByRole('group', { name: '接听' }))
    expect(answer.queryByRole('combobox', { name: '接听' })).toBeNull()
    await user.click(answer.getByRole('button', { name: '添加回应' }))
    await user.click(answer.getByRole('button', { name: '添加回应' }))
    fireEvent.change(answer.getByRole('textbox', { name: '回应 1 文案' }), { target: { value: '去停车场' } })
    fireEvent.change(answer.getByRole('textbox', { name: '回应 2 文案' }), { target: { value: '留在这里' } })
    await choose(within(group.getByRole('group', { name: '去停车场' })).getByRole('combobox', { name: '去停车场' }), '去停车场')
    await choose(within(group.getByRole('group', { name: '留在这里' })).getByRole('combobox', { name: '留在这里' }), '留在这里')
    await choose(group.getByRole('combobox', { name: '拒接' }), '挂断来电')
    await user.click(answer.getByRole('button', { name: '添加变量更新' }))
    await choose(answer.getByRole('combobox', { name: '更新 1 的值' }), '是')
    await user.click(screen.getByRole('button', { name: '保存组件' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      version: '1.2.0',
      pathBindings: {
        answer: {
          label: '接听',
          responses: [
            { id: 'response-1', label: '去停车场' },
            { id: 'response-2', label: '留在这里' },
          ],
          onSelectEffects: [{ variableId: 'answered', operation: 'set', value: true }],
        },
        'answer/response-1': { label: '去停车场', edgeId: 'to-parking' },
        'answer/response-2': { label: '留在这里', edgeId: 'to-stay' },
        decline: { label: '拒接', edgeId: 'to-decline' },
      },
    }))
  })
})
