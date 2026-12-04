import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import type { InteractiveProject, InteractiveVariable } from '@dreamloom/script-core'
import {
  InteractiveEdgeRuleEditor,
  InteractiveEffectsEditor,
  InteractiveVariablePanel,
} from './InteractiveRules.js'
import type { InteractiveVariableSession } from './InteractiveRules.js'

const key: InteractiveVariable = {
  id: 'key',
  name: '有钥匙',
  type: 'boolean',
  initial: false,
}

const code: InteractiveVariable = {
  id: 'code',
  name: '知道密码',
  type: 'boolean',
  initial: false,
}

const replays: InteractiveVariable = {
  id: 'replays',
  name: '监控回看次数',
  type: 'integer',
  initial: 0,
}

const attempts: InteractiveVariable = {
  id: 'attempts',
  name: '尝试次数',
  type: 'integer',
  initial: 0,
}

const variables = { global: [key, code], local: [replays, attempts] }

describe('InteractiveEdgeRuleEditor', () => {
  test('limits boolean checks to boolean operators and emits undefined for an empty rule', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <InteractiveEdgeRuleEditor
        variables={variables}
        rule={{ mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: false }] }}
        onChange={onChange}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: '条件 1 运算' }))
    const operators = await screen.findByRole('listbox')
    expect(within(operators).getByRole('option', { name: '等于' })).toBeInTheDocument()
    expect(within(operators).queryByRole('option', { name: '大于' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: '删除条件 1' }))

    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })

  test('adds a typed first check from an undefined rule', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <InteractiveEdgeRuleEditor variables={variables} rule={undefined} onChange={onChange} />,
    )

    await user.click(screen.getByRole('button', { name: '添加条件' }))

    expect(onChange).toHaveBeenCalledWith({
      mode: 'all',
      checks: [{ variableId: 'key', operator: 'eq', value: false }],
    })
  })

  test('normalizes operator and value when a check switches variable types', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <InteractiveEdgeRuleEditor
        variables={variables}
        rule={{ mode: 'all', checks: [{ variableId: 'replays', operator: 'gt', value: 2 }] }}
        onChange={onChange}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: '条件 1 变量' }))
    await user.click(await screen.findByRole('option', { name: '有钥匙' }))

    expect(onChange).toHaveBeenLastCalledWith({
      mode: 'all',
      checks: [{ variableId: 'key', operator: 'eq', value: false }],
    })
  })

  test('preserves integer operators when switching between integer variables', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <InteractiveEdgeRuleEditor
        variables={variables}
        rule={{ mode: 'all', checks: [{ variableId: 'replays', operator: 'ne', value: 1 }] }}
        onChange={onChange}
      />,
    )

    const variable = screen.getByRole('combobox', { name: '条件 1 变量' })
    expect(variable).toHaveTextContent('监控回看次数')
    await user.click(variable)
    await user.click(await screen.findByRole('option', { name: '尝试次数' }))

    expect(onChange).toHaveBeenLastCalledWith({
      mode: 'all',
      checks: [{ variableId: 'attempts', operator: 'ne', value: 1 }],
    })
  })
})

describe('InteractiveEffectsEditor', () => {
  test('offers only set for booleans and removes the final effect as an empty list', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <InteractiveEffectsEditor
        variables={variables}
        effects={[{ variableId: 'key', operation: 'set', value: false }]}
        onChange={onChange}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: '更新 1 运算' }))
    const operations = await screen.findByRole('listbox')
    expect(within(operations).getByRole('option', { name: '设为' })).toBeInTheDocument()
    expect(within(operations).queryByRole('option', { name: '增加' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: '删除更新 1' }))

    expect(onChange).toHaveBeenLastCalledWith([])
  })
})

describe('InteractiveVariablePanel', () => {
  const session = (): InteractiveVariableSession => ({
    upsertInteractiveVariable: vi.fn(),
    removeInteractiveVariable: vi.fn(),
  })

  test('blocks deletion and names every referencing node and edge', async () => {
    const user = userEvent.setup()
    const project: InteractiveProject = {
      variables: [key, code],
      flows: [
        {
          id: 'warehouse',
          name: '旧仓库',
          variables: [replays],
          nodes: [
            {
              id: 'key-node',
              name: '找到钥匙',
              sceneId: 'key-scene',
              x: 0,
              y: 0,
              effects: [{ variableId: 'key', operation: 'set', value: true }],
            },
            {
              id: 'pickup',
              name: '检查钥匙',
              sceneId: 'pickup-scene',
              x: 0,
              y: 0,
              media: { kind: 'video' },
              action: {
                id: 'pick-key', label: '拾取', openAtMs: 0,
                rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: false }] },
                effects: [{ variableId: 'key', operation: 'set', value: true }],
              },
            },
            { id: 'search', name: '仓库调查', sceneId: 'search-scene', x: 0, y: 0 },
            { id: 'side-door', name: '打开侧门', sceneId: 'door-scene', x: 0, y: 0 },
          ],
          edges: [
            {
              id: 'open-door',
              label: '走侧门',
              kind: 'choice',
              order: 0,
              from: { flowId: 'warehouse', nodeId: 'search' },
              to: { flowId: 'warehouse', nodeId: 'side-door' },
              rule: {
                mode: 'all',
                checks: [{ variableId: 'key', operator: 'eq', value: true }],
              },
            },
          ],
        },
      ],
    }
    const api = session()
    render(
      <InteractiveVariablePanel
        project={project}
        flow={project.flows[0]!}
        session={api}
      />,
    )

    await user.click(screen.getByRole('button', { name: '删除变量 有钥匙' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/找到钥匙/)).toBeInTheDocument()
    expect(within(dialog).getByText(/检查钥匙/)).toBeInTheDocument()
    expect(within(dialog).getByText(/走侧门/)).toBeInTheDocument()
    expect(api.removeInteractiveVariable).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: '删除变量 监控回看次数' }))
    expect(api.removeInteractiveVariable).toHaveBeenCalledWith('warehouse', 'replays')
  })

  test('blocks deletion and identifies challenge effects and pity counters', async () => {
    const user = userEvent.setup()
    const api = session()
    const project: InteractiveProject = {
      variables: [attempts],
      flows: [{
        id: 'warehouse', name: '旧仓库', variables: [], edges: [],
        nodes: [
          {
            id: 'door', name: '库门', sceneId: 'door-scene', x: 0, y: 0,
            challenge: {
              kind: 'unlock', id: 'lock', label: '门锁', openAtMs: 0, digits: 4, maxAttempts: 3,
              answerHash: 'sha256:9af15b336e6a9619928537df30b2e6a2376569fcf9d7e773eccede65606529a0',
              successEffects: [], lockedEffects: [{ variableId: attempts.id, operation: 'add', value: 1 }],
            },
          },
          {
            id: 'pack', name: '卡包', sceneId: 'pack-scene', x: 0, y: 0,
            challenge: {
              kind: 'draw', id: 'draw', label: '抽卡', openAtMs: 0,
              outcomes: [{ id: 'rare', label: '稀有卡', weight: 1 }],
              pity: { variableId: attempts.id, afterMisses: 4, outcomeId: 'rare' },
            },
          },
        ],
      }],
    }
    render(<InteractiveVariablePanel project={project} flow={project.flows[0]!} session={api} />)
    await user.click(screen.getByRole('button', { name: '删除变量 尝试次数' }))

    const dialog = within(await screen.findByRole('alertdialog'))
    expect(dialog.getByText(/库门/)).toBeInTheDocument()
    expect(dialog.getByText(/卡包/)).toBeInTheDocument()
    expect(dialog.getByText(/次数耗尽/)).toBeInTheDocument()
    expect(dialog.getByText(/保底/)).toBeInTheDocument()
    expect(api.removeInteractiveVariable).not.toHaveBeenCalled()
  })

  test('disables result writes to pity-managed variables while allowing the stale effect to be removed', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<InteractiveEffectsEditor variables={{ global: [attempts], local: [] }}
      effects={[{ variableId: attempts.id, operation: 'add', value: 1 }]}
      readOnlyVariableIds={new Set([attempts.id])} onChange={onChange} />)

    expect(screen.getByText(/保底管理/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '添加变量更新' })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '删除更新 1' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  test('adds variables into the requested scope with a type-safe initial value', async () => {
    const user = userEvent.setup()
    const project: InteractiveProject = {
      variables: [key],
      flows: [
        {
          id: 'warehouse',
          name: '旧仓库',
          variables: [],
          nodes: [],
          edges: [],
        },
      ],
    }
    const api = session()
    render(
      <InteractiveVariablePanel
        project={project}
        flow={project.flows[0]!}
        session={api}
      />,
    )

    await user.click(screen.getByRole('button', { name: '在剧本全局添加布尔变量' }))
    expect(api.upsertInteractiveVariable).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ type: 'boolean', initial: false }),
    )

    await user.click(screen.getByRole('button', { name: '在当前流程添加整数变量' }))
    expect(api.upsertInteractiveVariable).toHaveBeenCalledWith(
      'warehouse',
      expect.objectContaining({ type: 'integer', initial: 0 }),
    )
  })

  test('rejects duplicate names within one scope without writing', async () => {
    const user = userEvent.setup()
    const project: InteractiveProject = {
      variables: [key, code],
      flows: [
        {
          id: 'warehouse',
          name: '旧仓库',
          variables: [],
          nodes: [],
          edges: [],
        },
      ],
    }
    const api = session()
    render(
      <InteractiveVariablePanel
        project={project}
        flow={project.flows[0]!}
        session={api}
      />,
    )

    const name = screen.getByRole('textbox', { name: '剧本全局变量 1 名称' })
    await user.clear(name)
    await user.type(name, '知道密码')
    await user.tab()

    expect(screen.getByText('同一作用域内的变量名称不能重复。')).toBeInTheDocument()
    expect(api.upsertInteractiveVariable).not.toHaveBeenCalled()
  })
})
