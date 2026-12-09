import { describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { emptyScriptTaskCounts } from '@dreamloom/script-core'
import { groupAssistantParts, latestTodoListSnapshot } from './message-activity.js'
import type { ToolPart } from './tool-presentation.js'

const message = (parts: UIMessage['parts']): UIMessage => ({ id: 'm1', role: 'assistant', parts })

const readPart = (toolCallId: string, name = 'list_characters'): ToolPart =>
  ({
    type: `tool-${name}`,
    toolCallId,
    state: 'output-available',
    output: {},
    toolMetadata: { impact: 'read' },
  }) as unknown as ToolPart

const writePart = (toolCallId: string, name = 'upsert_character'): ToolPart =>
  ({
    type: `tool-${name}`,
    toolCallId,
    state: 'output-available',
    output: {},
    toolMetadata: { impact: 'write' },
  }) as unknown as ToolPart

const cameraEditPart = (toolCallId: string): ToolPart =>
  ({
    type: 'tool-edit_camera_studio_stage',
    toolCallId,
    state: 'output-available',
    output: { type: 'editStage', sceneId: 'scene-1', revision: 2 },
    toolMetadata: { impact: 'write', resource: 'camera-studio' },
  }) as unknown as ToolPart

const interactiveEditPart = (toolCallId: string, name = 'update_interactive_node'): ToolPart =>
  ({
    type: `tool-${name}`,
    toolCallId,
    state: 'output-available',
    output: { name: `节点 ${toolCallId}`, updated: true },
    toolMetadata: { impact: 'write', resource: name.includes('edge') ? 'interactive-edge' : 'interactive-node' },
  }) as unknown as ToolPart

const reasoning = (text: string, state: 'streaming' | 'done' = 'done') => ({ type: 'reasoning' as const, text, state })

describe('groupAssistantParts', () => {
  test('keeps Todo List tools out of transcript activity', () => {
    const todos = [
      { id: 'read', content: '读原文', status: 'completed' as const },
      { id: 'translate', content: '续译第 7–9 场', status: 'in_progress' as const },
    ]
    const nodes = groupAssistantParts(message([
      { type: 'text', text: '继续处理。' },
      { type: 'tool-write_todos', toolCallId: 'plan', state: 'output-available', input: { todos }, output: { todos } },
      { type: 'text', text: '下一步继续。' },
    ]))
    expect(nodes.map((node) => node.kind)).toEqual(['text', 'text'])
  })

  test('uses the todo active at each call and ends the last fold when the plan finishes', () => {
    const plan = (id: string, content: string, status: 'in_progress' | 'completed'): UIMessage['parts'][number] => ({
      type: 'tool-write_todos', toolCallId: id, state: 'output-available', input: {},
      output: { todos: [{ id, content, status }] },
    })
    const nodes = groupAssistantParts(message([
      plan('first', '检查渡口的分支', 'in_progress'), readPart('r1') as never,
      { type: 'step-start' }, writePart('edit') as never,
      plan('second', '整理结尾镜头', 'in_progress'), readPart('r2') as never,
      plan('done', '整理结尾镜头', 'completed'), readPart('r3') as never,
    ]))
    expect(nodes).toMatchObject([
      { kind: 'work', title: '检查渡口的分支', current: false, details: [{ kind: 'read-tools' }, { kind: 'write-tool' }] },
      { kind: 'work', title: '整理结尾镜头', current: false, details: [{ kind: 'read-tools' }] },
      { kind: 'read-tools' },
    ])
  })

  test('requires a fresh objective after prose, a file or a script task', () => {
    const title = '核对出场角色'
    const heading = (id: string): UIMessage['parts'][number] => ({
      type: 'tool-describe_work', toolCallId: id, state: 'output-available', input: { title }, output: { title },
    })
    const boundaries: UIMessage['parts'] = [
      { type: 'text', text: '开始调整下一幕。' },
      { type: 'file', mediaType: 'text/plain', url: 'file.txt' },
      { type: 'data-script-task', id: 'task', data: { kind: 'import', startToolCallId: 'start',
        activeCount: 0, status: 'completed', counts: emptyScriptTaskCounts() } },
    ]
    for (const boundary of boundaries) {
      const nodes = groupAssistantParts(message([
        heading('first'), readPart('a') as never, boundary, writePart('b') as never,
        heading('next'), readPart('c') as never,
      ]))
      expect(nodes).toMatchObject([
        { kind: 'work', key: 'm1:work:first', current: false }, {},
        { kind: 'write-tool' }, { kind: 'work', key: 'm1:work:next', current: true },
      ])
    }
  })

  test('keeps repeated snapshots of one todo together and separates distinct todos with the same title', () => {
    const plan = (callId: string, id: string): UIMessage['parts'][number] => ({
      type: 'tool-write_todos', toolCallId: callId, state: 'output-available', input: {},
      output: { todos: [{ id, content: '复核译文', status: 'in_progress' }] },
    })
    const nodes = groupAssistantParts(message([
      plan('one', 'a'), readPart('a1') as never, plan('two', 'a'), readPart('a2') as never,
      plan('three', 'b'), readPart('b') as never,
    ]))
    expect(nodes).toMatchObject([
      { kind: 'work', key: 'm1:work:one', current: false, details: [{ kind: 'read-tools' }, { kind: 'read-tools' }] },
      { kind: 'work', key: 'm1:work:three', current: true },
    ])
  })

  test('uses the latest successful Todo snapshot and ignores failed or malformed updates', () => {
    const first = [
      { id: 'read', content: '读原文', status: 'completed' as const },
      { id: 'translate', content: '续译第 7–9 场', status: 'in_progress' as const },
      { id: 'review', content: '检查译文', status: 'pending' as const },
    ]
    const updated = first.map((todo) => ({
      ...todo,
      status: todo.id === 'review' ? 'in_progress' as const : 'completed' as const,
    }))
    const todoPart = (id: string, todos: typeof first): UIMessage['parts'][number] => ({
      type: 'tool-write_todos', toolCallId: id, state: 'output-available', input: { todos }, output: { todos },
    })

    expect(latestTodoListSnapshot([
      { id: 'a1', role: 'assistant', parts: [todoPart('create', first)] },
      {
        id: 'a2',
        role: 'assistant',
        parts: [
          todoPart('update', updated),
          { type: 'tool-write_todos', toolCallId: 'failed', state: 'output-error', input: {}, errorText: 'failed' },
        ],
      },
    ])).toEqual(updated)
  })

  test('merges adjacent reasoning parts and splits on text', () => {
    const nodes = groupAssistantParts(
      message([reasoning('a'), reasoning('b'), { type: 'text', text: '正文' }, reasoning('c')]),
    )
    expect(nodes.map((n) => n.kind)).toEqual(['reasoning', 'text', 'reasoning'])
    const first = nodes[0]
    if (first?.kind !== 'reasoning') throw new Error('expected a reasoning node')
    expect(first.parts.map((p) => p.text)).toEqual(['a', 'b'])
  })

  test('merges adjacent read tools and splits on text, file, step-start and write', () => {
    const nodes = groupAssistantParts(
      message([
        readPart('r1') as never,
        readPart('r2') as never,
        { type: 'text', text: '中间' },
        readPart('r3') as never,
        { type: 'file', mediaType: 'text/plain', url: 'blob:x' },
        readPart('r4') as never,
        { type: 'step-start' },
        readPart('r5') as never,
        writePart('w1') as never,
        readPart('r6') as never,
      ]),
    )
    expect(nodes.map((n) => n.kind)).toEqual([
      'read-tools',
      'text',
      'read-tools',
      'file',
      'read-tools',
      'read-tools',
      'write-tool',
      'read-tools',
    ])
  })

  test('consecutive writes stay independent and unknown tools stay visible', () => {
    const unknown = {
      type: 'tool-never_seen',
      toolCallId: 'u1',
      state: 'output-available',
      output: {},
    } as unknown as ToolPart
    const nodes = groupAssistantParts(
      message([writePart('w1') as never, writePart('w2') as never, unknown as never, readPart('r1') as never]),
    )
    expect(nodes.map((n) => n.kind)).toEqual(['write-tool', 'write-tool', 'unknown-tool', 'read-tools'])
  })

  test('merges adjacent script import writes including legacy calls without metadata', () => {
    const parts = [
      writePart('scene-1', 'create_scene'),
      writePart('blocks-1', 'append_blocks'),
      writePart('scene-2', 'create_scene'),
      writePart('blocks-2', 'append_blocks'),
    ].map(({ toolMetadata: _metadata, ...part }) => part)
    const nodes = groupAssistantParts(message(parts as never))
    expect(nodes.map((node) => node.kind)).toEqual(['script-write-tools'])
    expect(nodes[0]?.key).toBe('m1:script-write:scene-1')
    if (nodes[0]?.kind !== 'script-write-tools') throw new Error('expected a script write group')
    expect(nodes[0].parts.map((part) => part.toolCallId)).toEqual(['scene-1', 'blocks-1', 'scene-2', 'blocks-2'])
  })

  test('text, other writes and read tools split script import groups', () => {
    const nodes = groupAssistantParts(
      message([
        writePart('scene-1', 'create_scene') as never,
        writePart('blocks-1', 'append_blocks') as never,
        { type: 'text', text: '继续录入' },
        writePart('scene-2', 'create_scene') as never,
        writePart('blocks-2', 'append_blocks') as never,
        writePart('other', 'update_block') as never,
        writePart('scene-3', 'create_scene') as never,
        readPart('read', 'read_script') as never,
      ]),
    )
    expect(nodes.map((node) => node.kind)).toEqual([
      'script-write-tools',
      'text',
      'script-write-tools',
      'write-tool',
      'write-tool',
      'read-tools',
    ])
  })

  test('a lone script import call keeps its normal change row', () => {
    const nodes = groupAssistantParts(message([writePart('scene-1', 'create_scene') as never]))
    expect(nodes.map((node) => node.kind)).toEqual(['write-tool'])
  })

  test('folds consecutive legacy block moves and rewrites across model steps', () => {
    const nodes = groupAssistantParts(message([
      writePart('move', 'move_block') as never,
      { type: 'step-start' },
      writePart('rewrite', 'update_block_range') as never,
    ]))
    expect(nodes).toMatchObject([{ kind: 'script-write-tools', parts: [
      { toolCallId: 'move' }, { toolCallId: 'rewrite' },
    ] }])
  })

  test('folds consecutive Camera Studio edits across model steps and reasoning', () => {
    const nodes = groupAssistantParts(message([
      cameraEditPart('edit-1') as never,
      { type: 'step-start' },
      reasoning('继续布置'),
      cameraEditPart('edit-2') as never,
      cameraEditPart('camera-1') as never,
    ]))
    const group = nodes.find((node) => node.kind === 'camera-studio-write-tools')
    if (group?.kind !== 'camera-studio-write-tools') throw new Error('expected a Camera Studio write group')
    expect(group.key).toBe('m1:camera-studio-write:edit-1')
    expect(group.parts.map((part) => part.toolCallId)).toEqual(['edit-1', 'edit-2', 'camera-1'])
  })

  test('text and reads split Camera Studio edit groups; a lone edit stays a change row', () => {
    const nodes = groupAssistantParts(message([
      cameraEditPart('edit-1') as never,
      cameraEditPart('edit-2') as never,
      readPart('inspect', 'inspect_camera_studio') as never,
      cameraEditPart('edit-3') as never,
      { type: 'text', text: '布景调整完成。' },
      cameraEditPart('edit-4') as never,
    ]))
    expect(nodes.map((node) => node.kind)).toEqual([
      'camera-studio-write-tools',
      'read-tools',
      'write-tool',
      'text',
      'write-tool',
    ])
  })

  test('folds consecutive interactive-film edits across model steps and reasoning', () => {
    const nodes = groupAssistantParts(message([
      interactiveEditPart('node-1') as never,
      { type: 'step-start' },
      reasoning('继续调整分支'),
      interactiveEditPart('edge-1', 'upsert_interactive_edge') as never,
      interactiveEditPart('node-2') as never,
    ]))
    expect(nodes.map((node) => node.kind)).toEqual(['interactive-write-tools', 'reasoning'])
    const group = nodes[0]
    if (group?.kind !== 'interactive-write-tools') throw new Error('expected an interactive write group')
    expect(group.key).toBe('m1:interactive-write:node-1')
    expect(group.parts.map((part) => part.toolCallId)).toEqual(['node-1', 'edge-1', 'node-2'])
  })

  test('text and reads split interactive-film edit groups while single edits stay foldable', () => {
    const nodes = groupAssistantParts(message([
      interactiveEditPart('node-1') as never,
      interactiveEditPart('node-2') as never,
      readPart('read', 'read_interactive_flow') as never,
      interactiveEditPart('node-3') as never,
      { type: 'text', text: '分支调整完成。' },
      interactiveEditPart('node-4') as never,
    ]))
    expect(nodes.map((node) => node.kind)).toEqual([
      'interactive-write-tools',
      'read-tools',
      'interactive-write-tools',
      'text',
      'interactive-write-tools',
    ])
  })

  test('interactive-film edits do not merge into a neighbouring script group', () => {
    const nodes = groupAssistantParts(message([
      writePart('scene-1', 'create_scene') as never,
      writePart('blocks-1', 'append_blocks') as never,
      interactiveEditPart('node-1') as never,
      interactiveEditPart('node-2') as never,
    ]))
    expect(nodes.map((node) => node.kind)).toEqual(['script-write-tools', 'interactive-write-tools'])
  })

  test('keeps task-linked scene result tags in the task details', () => {
    const sceneRef = {
      type: 'data-resource-ref',
      data: { role: 'result', groupId: 'tool-result:scene', ref: {
        v: 1, kind: 'scene', id: 'scene_1', episodeId: 'episode_1', snapshot: { label: '仓库' },
      } },
    } as const
    const nodes = groupAssistantParts(message([
      writePart('start', 'manage_script_task') as never,
      { type: 'data-script-task', id: 'task', data: {
        kind: 'import', startToolCallId: 'start', status: 'completed', activeCount: 0,
        counts: emptyScriptTaskCounts(),
      } },
      { type: 'data-script-task-tool', id: 'scene', data: { taskId: 'task' } },
      writePart('scene', 'create_scene') as never,
      sceneRef,
      { type: 'text', text: '已录入。' },
    ]))
    expect(nodes.map((node) => node.kind)).toEqual(['script-task', 'text'])
    const [task] = nodes
    if (task?.kind !== 'script-task') throw new Error('expected a task')
    expect(task.refsByCall.get('scene')).toEqual([sceneRef])
  })

  test('preserves the original relative order of nodes', () => {
    const nodes = groupAssistantParts(
      message([
        { type: 'text', text: '1' },
        readPart('r1') as never,
        { type: 'text', text: '2' },
        writePart('w1') as never,
        { type: 'text', text: '3' },
      ]),
    )
    expect(
      nodes.map((n) => (n.kind === 'text' ? n.part.text : n.kind === 'write-tool' ? n.part.toolCallId : n.kind)),
    ).toEqual(['1', 'read-tools', '2', 'w1', '3'])
  })

  test('node keys stay stable when a tool result arrives', () => {
    const before = groupAssistantParts(
      message([readPart('r1') as never, readPart('r2') as never, writePart('w1') as never]),
    )
    const after = groupAssistantParts(
      message([
        { ...readPart('r1'), state: 'output-available', output: { characters: [] } } as never,
        { ...readPart('r2'), state: 'output-available', output: { sets: [] } } as never,
        { ...writePart('w1'), state: 'output-available', output: { character: { name: '老周' } } } as never,
      ]),
    )
    expect(after.map((n) => n.key)).toEqual(before.map((n) => n.key))
  })

  test('script write group keys remain stable as calls finish and more arrive', () => {
    const before = groupAssistantParts(
      message([
        writePart('scene-1', 'create_scene') as never,
        writePart('blocks-1', 'append_blocks') as never,
      ]),
    )
    const after = groupAssistantParts(
      message([
        { ...writePart('scene-1', 'create_scene'), output: { sceneId: 's1' } } as never,
        { ...writePart('blocks-1', 'append_blocks'), output: { blockIds: ['b1'] } } as never,
        writePart('scene-2', 'create_scene') as never,
      ]),
    )
    expect(after[0]?.key).toBe(before[0]?.key)
  })

  test('keeps one script import group across tool steps and intermediate reasoning', () => {
    const parts = Array.from({ length: 20 }, (_, index) => [
      { type: 'step-start' },
      reasoning(`第 ${index + 1} 场`),
      writePart(`blocks-${index}`, 'append_blocks'),
      writePart(`scene-${index}`, 'create_scene'),
    ]).flat()
    const nodes = groupAssistantParts(message(parts as never))
    const groups = nodes.filter((node) => node.kind === 'script-write-tools')
    expect(groups).toHaveLength(1)
    expect(groups[0]?.key).toBe('m1:script-write:blocks-0')
    if (groups[0]?.kind !== 'script-write-tools') throw new Error('expected one script write group')
    expect(groups[0].parts).toHaveLength(40)
  })

  test('keeps the script group when reasoning arrives between import calls', () => {
    const nodes = groupAssistantParts(
      message([
        writePart('scene-1', 'create_scene') as never,
        { type: 'step-start' },
        reasoning('继续写入'),
        writePart('blocks-1', 'append_blocks') as never,
      ]),
    )
    const group = nodes.find((node) => node.kind === 'script-write-tools')
    if (group?.kind !== 'script-write-tools') throw new Error('expected a script write group')
    expect(group.parts.map((part) => part.toolCallId)).toEqual(['scene-1', 'blocks-1'])
  })

  test('step-start produces no node; data parts become unrendered other nodes that break groups', () => {
    const nodes = groupAssistantParts(
      message([
        { type: 'step-start' },
        readPart('r1') as never,
        { type: 'data-progress', data: { value: 1 } } as never,
        readPart('r2') as never,
      ]),
    )
    expect(nodes.map((n) => n.kind)).toEqual(['read-tools', 'other', 'read-tools'])
  })

  test('handles empty parts and single text parts', () => {
    expect(groupAssistantParts(message([]))).toEqual([])
    const nodes = groupAssistantParts(message([{ type: 'text', text: 'hello' }]))
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.kind).toBe('text')
  })

  test('legacy history without metadata still groups read tools and isolates writes', () => {
    const legacyRead = {
      type: 'tool-read_script',
      toolCallId: 'r1',
      state: 'output-available',
      output: {},
    } as unknown as ToolPart
    const legacyWrite = {
      type: 'tool-delete_character',
      toolCallId: 'w1',
      state: 'output-available',
      output: {},
    } as unknown as ToolPart
    const nodes = groupAssistantParts(message([legacyRead as never, legacyWrite as never]))
    expect(nodes.map((n) => n.kind)).toEqual(['read-tools', 'unknown-tool'])
  })

  test('a result ref after its tool becomes a resource-refs node, not other', () => {
    const ref = {
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:w1',
        ref: {
          v: 1,
          kind: 'storyboard',
          id: 'scene_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          snapshot: { label: '分镜板' },
        },
      },
    } as const
    const nodes = groupAssistantParts(
      message([writePart('w1', 'create_storyboard_shots') as never, ref as never]),
    )
    expect(nodes.map((n) => n.kind)).toEqual(['write-tool', 'resource-refs'])
    const refs = nodes[1]
    if (refs?.kind !== 'resource-refs') throw new Error('expected a resource-refs node')
    expect(refs.parts).toHaveLength(1)
    expect(refs.key).toBe('m1:resource-refs:tool-result:w1:result:1')
  })

  test('adjacent ref parts with the same group combine into one node', () => {
    const ref = (groupId: string) => ({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId,
        ref: {
          v: 1,
          kind: 'storyboard',
          id: 'scene_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          snapshot: { label: '分镜板' },
        },
      },
    }) as const
    const nodes = groupAssistantParts(message([ref('g1') as never, ref('g1') as never]))
    expect(nodes.map((n) => n.kind)).toEqual(['resource-refs'])
    const group = nodes[0]
    if (group?.kind !== 'resource-refs') throw new Error('expected a resource-refs node')
    expect(group.parts).toHaveLength(2)
    expect(group.key).toBe('m1:resource-refs:g1:result:0')
    expect(
      groupAssistantParts(message([ref('g1') as never, ref('g1') as never, ref('g1') as never]))[0]?.key,
    ).toBe(group.key)
    expect(groupAssistantParts({ ...message([]), parts: [{ type: 'text', text: '普通消息' }] })[0]?.key).toBe(
      'm1:text:0',
    )
  })

  test('text, file and unknown parts break ref groups; refs break read groups', () => {
    const ref = (groupId: string) => ({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId,
        ref: {
          v: 1,
          kind: 'storyboard',
          id: 'scene_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          snapshot: { label: '分镜板' },
        },
      },
    }) as const
    const nodes = groupAssistantParts(
      message([
        readPart('r1') as never,
        ref('g1') as never,
        ref('g1') as never,
        { type: 'text', text: '中间' },
        ref('g1') as never,
        { type: 'file', mediaType: 'text/plain', url: 'blob:x' } as never,
        ref('g1') as never,
        writePart('w1') as never,
        ref('g2') as never,
      ]),
    )
    expect(nodes.map((n) => n.kind)).toEqual([
      'read-tools',
      'resource-refs',
      'text',
      'resource-refs',
      'file',
      'resource-refs',
      'write-tool',
      'resource-refs',
    ])
    expect(nodes[1]?.kind === 'resource-refs' && nodes[1].parts).toHaveLength(2)
    expect(nodes[3]?.kind === 'resource-refs' && nodes[3].parts).toHaveLength(1)
    expect(nodes[5]?.kind === 'resource-refs' && nodes[5].parts).toHaveLength(1)
    const refKeys = nodes.flatMap((node) => (node.kind === 'resource-refs' ? [node.key] : []))
    expect(new Set(refKeys).size).toBe(refKeys.length)
    expect(refKeys).toEqual([
      'm1:resource-refs:g1:result:1',
      'm1:resource-refs:g1:result:4',
      'm1:resource-refs:g1:result:6',
      'm1:resource-refs:g2:result:8',
    ])
  })

  test('an invalid data-resource-ref stays other and is not rendered', () => {
    const invalid = {
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'g1',
        ref: {
          v: 1,
          kind: 'storyboard',
          id: 'scene_001',
          episodeId: 'episode_001',
          snapshot: { label: '分镜板' },
        },
      },
    } as const
    const nodes = groupAssistantParts(message([invalid as never]))
    expect(nodes.map((n) => n.kind)).toEqual(['other'])
  })
})
