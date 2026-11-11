import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { CONVERTIBLE_BLOCK_TYPES } from '@dreamloom/script-react'
import type { ConvertibleBlockType } from '@dreamloom/script-react'
import { setScriptLanguage } from '@dreamloom/script-react'
import { ScriptFormatPanel } from './ScriptFormatPanel.js'

const editor = {} as Editor
const anchor = { left: 20, top: 30, width: 24, height: 24 }

/** Verbatim copy of the zh block-type table (pre-i18n script-core copy). */
const ZH_BLOCK_TYPE_LABELS: Record<ConvertibleBlockType, string> = {
  sceneHeading: '场次',
  characterCue: '人物',
  action: '动作',
  dialogue: '台词',
  parenthetical: '括注',
  transition: '转场',
  subtitle: '字幕',
  note: '旁注',
}

afterEach(() => {
  // zh-CN is the default; reset so other suites see the default language.
  setScriptLanguage('zh-CN')
})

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
    for (const type of CONVERTIBLE_BLOCK_TYPES) {
      const item = screen.getByRole('menuitemradio', { name: ZH_BLOCK_TYPE_LABELS[type] })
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

  it('re-renders block labels in English after a language switch', () => {
    setScriptLanguage('en')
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
    expect(
      screen.getByRole('menuitemradio', { name: 'Dialogue' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('menuitemradio', { name: 'Scene heading' }),
    ).toBeInTheDocument()
  })
})
