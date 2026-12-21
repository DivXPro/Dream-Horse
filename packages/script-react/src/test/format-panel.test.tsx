import '@testing-library/jest-dom/vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { CONVERTIBLE_BLOCK_TYPES } from '../extensions/block-convert.js'
import { BLOCK_FORMAT_MENU_EVENT } from '../extensions/block-drag-handle.js'
import { ScriptEditor } from '../index.js'
import { registerScriptComponents } from '../component-registry.js'
import type { FormatPanelProps } from '../components/FormatPanel.js'

const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

function declarations(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`selector not found: ${selector}`)
  return css.slice(css.indexOf('{', start), css.indexOf('}', start))
}

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function renderEditor() {
  const editorRef: { current: Editor | null } = { current: null }
  render(
    <ScriptEditor
      session={createDramaSession(seedFeatureFilm())}
      episodeId="episode_001"
      format="hollywood"
      entityDictionary={createMemoryEntityDictionary(seedFeatureFilmEntities())}
      editorRef={editorRef}
    />,
  )
  return editorRef
}

/** Focus the editor and select across the first two blocks. */
async function focusAndSelect(editor: Editor) {
  const pm = editor.view.dom
  fireEvent.focus(pm)
  const first = editor.state.doc.child(0)
  const second = editor.state.doc.child(1)
  const from = 1
  const to = first.nodeSize + second.nodeSize - 1
  act(() => {
    editor.commands.setTextSelection(TextSelection.create(editor.state.doc, from, to))
  })
  await act(async () => {
    await nextTick()
  })
}

function openFormatMenu(editor: Editor, pos = 0) {
  act(() => {
    editor.view.dom.dispatchEvent(
      new CustomEvent(BLOCK_FORMAT_MENU_EVENT, {
        bubbles: true,
        detail: {
          blockId: 'block_001',
          pos,
          anchor: { left: 20, top: 30, width: 24, height: 24 },
        },
      }),
    )
  })
}

describe('format panel', () => {
  it('opens the registered menu for the clicked block and closes after conversion', async () => {
    const seen: FormatPanelProps[] = []
    const Stub = (props: FormatPanelProps) => {
      seen.push(props)
      return (
        <button type="button" data-testid="stub-panel" onClick={() => props.convert('dialogue')}>
          stub:{props.blockTypes.length}:{props.current ?? 'mixed'}
        </button>
      )
    }
    const unregister = registerScriptComponents({ formatPanel: Stub })
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    openFormatMenu(editor)
    const stub = await screen.findByTestId('stub-panel')
    expect(stub.textContent).toBe('stub:1:sceneHeading')
    expect(seen[0]?.open).toBe(true)
    expect(seen[0]?.anchor).toEqual({ left: 20, top: 30, width: 24, height: 24 })
    expect(editor.view.dom.querySelector('.dl-block-menu-active')).not.toBeNull()

    fireEvent.click(stub)
    await nextTick()
    expect(editor.state.doc.child(0).type.name).toBe('dialogue')
    expect(editor.state.doc.child(1).type.name).toBe('action')
    expect(screen.queryByTestId('stub-panel')).toBeNull()
    expect(editor.view.dom.querySelector('.dl-block-menu-active')).toBeNull()
    unregister()
  })

  it('re-resolves the target block by id when the document changes while open', async () => {
    const Stub = ({ convert }: FormatPanelProps) => (
      <button type="button" data-testid="stub-panel" onClick={() => convert('dialogue')}>
        convert
      </button>
    )
    const unregister = registerScriptComponents({ formatPanel: Stub })
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    openFormatMenu(editor)
    act(() => {
      editor.commands.insertContentAt(0, {
        type: 'action',
        attrs: { blockId: 'block_remote_insert' },
      })
    })
    fireEvent.click(await screen.findByTestId('stub-panel'))
    await nextTick()

    expect(editor.state.doc.child(0).type.name).toBe('action')
    expect(editor.state.doc.child(0).attrs.blockId).toBe('block_remote_insert')
    expect(editor.state.doc.child(1).type.name).toBe('dialogue')
    expect(editor.state.doc.child(1).attrs.blockId).toBe('block_001')
    unregister()
  })

  it('returns focus to the editor when the menu closes', { retry: 2 }, async () => {
    const Stub = ({ onOpenChange }: FormatPanelProps) => (
      <button type="button" data-testid="stub-panel" onClick={() => onOpenChange(false)}>
        close
      </button>
    )
    const unregister = registerScriptComponents({ formatPanel: Stub })
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!
    act(() => {
      editor.commands.blur()
    })
    await nextTick()
    openFormatMenu(editor)

    try {
      fireEvent.click(await screen.findByTestId('stub-panel'))
      await vi.waitFor(() => expect(editor.isFocused).toBe(true), { timeout: 5000 })
    } finally {
      unregister()
    }
  })

  it('does not show a bubble for a text selection', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    await focusAndSelect(editorRef.current!)
    expect(screen.queryByTestId('dl-format-panel')).toBeNull()
  })

  it('falls back to the built-in menu when nothing is registered', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    openFormatMenu(editorRef.current!)
    expect(await screen.findByTestId('dl-format-panel')).not.toBeNull()
    for (const type of CONVERTIBLE_BLOCK_TYPES) {
      const button = screen.getByTestId(`dl-format-panel-${type}`)
      if (type === 'sceneHeading') {
        expect(button).toHaveAttribute('data-selected')
      } else {
        expect(button).not.toHaveAttribute('data-selected')
      }
    }
    expect(screen.getByTestId('dl-format-panel').textContent).not.toContain('块')
  })

  it('uses theme tokens for the toolbar chrome and states', () => {
    expect(declarations('.dl-format-panel')).toContain('background: var(--popover, #fff)')
    expect(declarations('.dl-format-panel')).toContain(
      'color: var(--popover-foreground, #2a2f2c)',
    )
    expect(declarations('.dl-format-panel')).toContain('border: 1px solid var(--border, #d8dcd9)')
    expect(declarations('.dl-format-panel-option:hover')).toContain(
      'background: var(--accent, rgba(107, 115, 112, 0.12))',
    )
    expect(declarations('.dl-format-panel-option[data-selected]')).toContain(
      'background: var(--accent, rgba(107, 115, 112, 0.16))',
    )
    expect(declarations('.dl-format-panel-option[data-selected]')).toContain(
      'color: var(--accent-foreground, inherit)',
    )
  })
})
