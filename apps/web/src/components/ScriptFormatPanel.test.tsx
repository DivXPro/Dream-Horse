import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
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
  characterCue: '角色',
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
  it('renders named icon menu items and checks only the current format', async () => {
    const user = userEvent.setup()
    render(
      <ScriptFormatPanel
        editor={editor}
        blockId="block_001"
        blockText="雨夜，林萧提着灯穿过码头。"
        blockTypes={['dialogue']}
        current="dialogue"
        convert={vi.fn()}
        remove={vi.fn()}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    const submenu = screen.getByRole('menuitem', { name: '更改块类型' })
    fireEvent.pointerEnter(submenu)
    fireEvent.click(submenu)
    await screen.findByRole('menuitemradio', { name: '场次' })
    for (const type of CONVERTIBLE_BLOCK_TYPES) {
      const item = screen.getByRole('menuitemradio', { name: ZH_BLOCK_TYPE_LABELS[type] })
      expect(item).toHaveAttribute('data-testid', `dl-format-panel-${type}`)
      expect(item).toHaveAttribute('aria-checked', String(type === 'dialogue'))
      expect(item).toHaveClass('gap-2.5')
      expect(item.querySelector('svg')).not.toBeNull()
    }
    expect(screen.getByRole('menuitemradio', { name: '场次' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('disables the scene heading format in a single-scene editor', async () => {
    const user = userEvent.setup()
    const convert = vi.fn()
    render(
      <ScriptFormatPanel
        editor={editor}
        blockId="block_001"
        blockText="雨夜，林萧提着灯穿过码头。"
        blockTypes={['action']}
        availableBlockTypes={CONVERTIBLE_BLOCK_TYPES.filter((type) => type !== 'sceneHeading')}
        current="action"
        convert={convert}
        remove={vi.fn()}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('menuitem', { name: '更改块类型' }))

    const heading = await screen.findByRole('menuitemradio', { name: '场次' })
    expect(heading).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(heading)
    expect(convert).not.toHaveBeenCalled()

    await user.click(screen.getByRole('menuitemradio', { name: '旁注' }))
    expect(convert).toHaveBeenCalledExactlyOnceWith('note')
  })

  it('converts to the clicked format', async () => {
    const user = userEvent.setup()
    const convert = vi.fn()
    render(
      <ScriptFormatPanel
        editor={editor}
        blockId="block_001"
        blockText="雨夜，林萧提着灯穿过码头。"
        blockTypes={['action']}
        current="action"
        convert={convert}
        remove={vi.fn()}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    const submenu = screen.getByRole('menuitem', { name: '更改块类型' })
    fireEvent.pointerEnter(submenu)
    fireEvent.click(submenu)
    await screen.findByRole('menuitemradio', { name: '旁注' })
    await user.click(screen.getByRole('menuitemradio', { name: '旁注' }))
    expect(convert).toHaveBeenCalledWith('note')
  })

  it('renders every top-level handler action with delete last and destructive on hover', () => {
    render(
      <ScriptFormatPanel
        editor={editor}
        blockId="block_001"
        blockText="雨夜，林萧提着灯穿过码头。"
        blockTypes={['dialogue']}
        current="dialogue"
        convert={vi.fn()}
        remove={vi.fn()}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    const order = ['更改块类型', '复制', '改写', '用 AI 编辑', '删除']
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent?.trim()),
    ).toEqual(order)
    for (const name of order) {
      expect(screen.getByRole('menuitem', { name }).querySelector('svg')).not.toBeNull()
    }
    const deleteItem = screen.getByRole('menuitem', { name: '删除' })
    expect(deleteItem).toHaveClass('hover:text-destructive', 'focus-visible:text-destructive', 'data-highlighted:text-destructive')
    expect(deleteItem).not.toHaveClass('text-destructive')
  })

  it('re-renders block labels in English after a language switch', async () => {
    setScriptLanguage('en')
    const user = userEvent.setup()
    render(
      <ScriptFormatPanel
        editor={editor}
        blockId="block_001"
        blockText="雨夜，林萧提着灯穿过码头。"
        blockTypes={['dialogue']}
        current="dialogue"
        convert={vi.fn()}
        remove={vi.fn()}
        open
        anchor={anchor}
        onOpenChange={vi.fn()}
      />,
    )
    const submenu = screen.getByRole('menuitem', { name: '更改块类型' })
    fireEvent.pointerEnter(submenu)
    fireEvent.click(submenu)
    expect(
      await screen.findByRole('menuitemradio', { name: 'Dialogue' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('menuitemradio', { name: 'Scene heading' }),
    ).toBeInTheDocument()
  })
})
