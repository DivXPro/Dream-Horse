import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { ToolCard } from './ToolCard.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const base = { toolCallId: 'tc1' }

describe('ToolCard', () => {
  test('running state shows spinner label with friendly name', () => {
    render(<ToolCard part={{ ...base, type: 'tool-list_characters', state: 'input-available', input: {} }} />)
    expect(screen.getByText('查询人物')).toBeDefined()
    expect(screen.getByText(/执行中/)).toBeDefined()
  })

  test('done state shows a result summary', () => {
    render(
      <ToolCard
        part={{ ...base, type: 'tool-list_characters', state: 'output-available', input: {}, output: { characters: [{ name: '老周' }], relations: [] } }}
      />,
    )
    expect(screen.getByText(/老周/)).toBeDefined()
  })

  test('prop list shows a friendly name and result count', () => {
    render(
      <ToolCard
        part={{ ...base, type: 'tool-list_props', state: 'output-available', input: {}, output: { props: [{ name: '青铜罗经' }] } }}
      />,
    )
    expect(screen.getByText('查询道具')).toBeDefined()
    expect(screen.getByText('共 1 个道具')).toBeDefined()
  })

  test('saved prop shows its name without raw JSON', () => {
    render(
      <ToolCard
        part={{ ...base, type: 'tool-upsert_prop', state: 'output-available', input: {}, output: { prop: { id: 'p1', name: '青铜罗经' } } }}
      />,
    )
    expect(screen.getByText('保存道具')).toBeDefined()
    expect(screen.getByText('已保存:青铜罗经')).toBeDefined()
    expect(screen.queryByText(/\{/)).toBeNull()
  })

  test('error state renders in destructive color', () => {
    render(<ToolCard part={{ ...base, type: 'tool-generate_character_image', state: 'output-error', input: {}, errorText: 'provider down' }} />)
    expect(screen.getByText(/provider down/)).toBeDefined()
  })

  test('unknown output shape never renders raw JSON (only a friendly confirmation)', () => {
    render(
      <ToolCard
        part={{ ...base, type: 'tool-get_character', state: 'output-available', input: {}, output: { character: { id: 'c1', name: '老周', notes: 'some long raw payload that must stay hidden' } } }}
      />,
    )
    expect(screen.getByText('已保存:老周')).toBeDefined()
    expect(screen.queryByText(/raw payload/)).toBeNull()
    expect(screen.queryByText(/\{/)).toBeNull()
  })
})
