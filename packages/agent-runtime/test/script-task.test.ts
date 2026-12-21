import { describe, expect, test } from 'vitest'
import type { UIMessageChunk } from 'ai'
import { createScriptTaskTurn } from '../src/agent/script-task.js'

const input = (toolCallId: string, toolName: string): UIMessageChunk =>
  ({ type: 'tool-input-available', toolCallId, toolName, input: {} })
const output = (toolCallId: string, result: unknown): UIMessageChunk =>
  ({ type: 'tool-output-available', toolCallId, output: result })

async function startTask(task: ReturnType<typeof createScriptTaskTurn>) {
  const start = await task.tool.execute!({ action: 'start', kind: 'continue_translation', title: '续译渡口重逢的三场戏', episodeLabel: '第 1 集' }, {
    toolCallId: 'start', messages: [], context: {},
  })
  task.observe(input('start', 'manage_script_task'))
  return task.observe(output('start', start))
}

describe('script task lifecycle', () => {
  test('keeps one task running across batches and counts only confirmed results', async () => {
    const task = createScriptTaskTurn('zh-CN')
    const [start] = await startTask(task)
    expect(start).toMatchObject({ type: 'data-script-task', data: { startToolCallId: 'start', status: 'running', title: '续译渡口重逢的三场戏' } })
    const taskId = start!.id
    expect(task.observe({ type: 'tool-input-start', toolCallId: 'move', toolName: 'move_block' })).toMatchObject([
      { type: 'data-script-task-tool', id: 'move', data: { taskId } },
      { id: taskId, data: { currentTool: 'move_block', activeCount: 1 } },
    ])
    expect(task.observe(input('move', 'move_block'))).toEqual([])
    task.observe(input('write', 'append_blocks'))
    expect(task.observe(output('write', { blockIds: ['b1', 'b2'] }))).toMatchObject([
      { id: taskId, data: { currentTool: 'move_block', activeCount: 1, counts: { appendedBlocks: 2 } } },
    ])
    expect(task.observe(output('write', { blockIds: ['b1', 'b2'] }))).toEqual([])
    expect(task.observe(output('move', { moved: true }))).toMatchObject([
      { id: taskId, data: { status: 'running', activeCount: 0, counts: { moveOperations: 1 } } },
    ])
    expect(task.observe({ type: 'finish-step' })).toEqual([])
    task.observe(input('finish', 'manage_script_task'))
    const finish = await task.tool.execute!({ action: 'finish', taskId }, {
      toolCallId: 'finish', messages: [], context: {},
    })
    task.observe(output('finish', finish))
    task.observe(input('failed', 'update_block'))
    task.observe(output('failed', { error: { code: 'NOT_FOUND' } }))
    expect(task.observe({ type: 'finish-step' })).toMatchObject([
      { id: taskId, data: { status: 'completed_with_errors', counts: { failedCalls: 1, failedWriteCalls: 1 } } },
    ])
    expect(task.interrupt()).toEqual([])
  })

  test('ends unfinished work with confirmed progress and preserves its tool links', async () => {
    const task = createScriptTaskTurn('en')
    await startTask(task)
    expect(task.observe(input('unrelated', 'list_assets'))).toEqual([])
    task.observe(input('read', 'read_script'))
    task.observe({ type: 'tool-output-error', toolCallId: 'read', errorText: 'Unavailable' })
    task.observe(input('pending', 'append_blocks'))
    expect(task.interrupt()).toMatchObject([
      { data: { status: 'incomplete', activeCount: 0, counts: { appendedBlocks: 0, failedCalls: 1, failedWriteCalls: 0 } } },
    ])
    expect(task.observe(output('pending', { blockIds: ['late'] }))).toEqual([])
    expect(task.transcriptParts().map(({ type }) => type)).toEqual([
      'data-script-task', 'data-script-task-tool', 'data-script-task-tool',
    ])
  })
})
