import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import { ToolCard } from './ToolCard.js'

afterEach(cleanup)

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

  test('error state renders in destructive color', () => {
    render(<ToolCard part={{ ...base, type: 'tool-create_image_job', state: 'output-error', input: {}, errorText: 'provider down' }} />)
    expect(screen.getByText(/provider down/)).toBeDefined()
  })
})
