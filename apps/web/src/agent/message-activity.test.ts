import { describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { groupAssistantParts } from './message-activity.js'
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

const reasoning = (text: string, state: 'streaming' | 'done' = 'done') => ({ type: 'reasoning' as const, text, state })

describe('groupAssistantParts', () => {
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
        { ...readPart('r2'), state: 'output-available', output: { locations: [] } } as never,
        { ...writePart('w1'), state: 'output-available', output: { character: { name: '老周' } } } as never,
      ]),
    )
    expect(after.map((n) => n.key)).toEqual(before.map((n) => n.key))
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
})
