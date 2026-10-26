import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { BLOCK_TYPE_LABELS } from '@dreamloom/script-react'
import { ScriptFormatPanel } from './ScriptFormatPanel.js'

const editor = {} as Editor
const anchor = { left: 20, top: 30, width: 24, height: 24 }

describe('ScriptFormatPanel', () => {
  it('renders named icon menu items and checks only the current format', () => {
    render(
      <ScriptFormatPanel
        editor={editor}
        blockTypes={['dialogue']}
        current="dialogue"
        convert={vi.fn()}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    for (const [type, label] of Object.entries(BLOCK_TYPE_LABELS)) {
      const item = screen.getByRole('menuitemradio', { name: label })
      expect(item).toHaveAttribute('data-testid', `dl-format-panel-${type}`)
      expect(item).toHaveAttribute('aria-checked', String(type === 'dialogue'))
      expect(item).toHaveClass('gap-2.5')
      expect(item.querySelector('svg')).not.toBeNull()
    }
  })

  it('converts to the clicked format', async () => {
    const user = userEvent.setup()
    const convert = vi.fn()
    render(
      <ScriptFormatPanel
        editor={editor}
        blockTypes={['action']}
        current="action"
        convert={convert}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('menuitemradio', { name: '旁注' }))
    expect(convert).toHaveBeenCalledWith('note')
  })
})
