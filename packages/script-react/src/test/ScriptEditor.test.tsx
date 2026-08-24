import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import {
  acceptSuggestion,
  createMemoryEntityDictionary,
  createWorkspaceSession,
  openWorkspaceStore,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { ParserSuggestion } from '@dreamloom/script-core'
import { useEditorState } from '@tiptap/react'
import { ScriptEditor, createScriptEditor, findCurrentScene } from '../index.js'
import { registerScriptComponents } from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('ScriptEditor', () => {
  it('creates a location immediately from a scene heading command', async () => {
    const user = userEvent.setup()
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    render(
      <ScriptEditor
        session={session}
        episodeId="episode_001"
        format="hollywood"
        entityDictionary={dictionary}
      />,
    )

    await user.click(screen.getByRole('button', { name: '新建地点' }))
    await user.type(screen.getByLabelText('地点名称'), '旧货码头巷道')
    await user.click(screen.getByRole('button', { name: '创建并关联' }))

    expect(dictionary.getLocations().map((item) => item.name)).toContain('旧货码头巷道')
  })

  it('disables entity creation when no dictionary is wired', () => {
    render(
      <ScriptEditor
        session={createWorkspaceSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="hollywood"
      />,
    )
    expect(screen.getByRole('button', { name: '新建地点' })).toBeDisabled()
  })

  it('maps the editorStyle prop onto --dl-* CSS variables on the root', () => {
    render(
      <ScriptEditor
        session={createWorkspaceSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="hollywood"
        editorStyle={{
          fontFamily: 'Songti SC',
          fontSize: '18px',
          lineHeight: '2',
          textColor: '#222222',
          mutedColor: '#888888',
          placeholderColor: '#aaaaaa',
        }}
      />,
    )
    const root = screen.getByTestId('dl-script-editor')
    expect(root.style.getPropertyValue('--dl-font-family')).toBe('Songti SC')
    expect(root.style.getPropertyValue('--dl-font-size')).toBe('18px')
    expect(root.style.getPropertyValue('--dl-line-height')).toBe('2')
    expect(root.style.getPropertyValue('--dl-text-color')).toBe('#222222')
    expect(root.style.getPropertyValue('--dl-muted-color')).toBe('#888888')
    expect(root.style.getPropertyValue('--dl-placeholder-color')).toBe('#aaaaaa')
  })

  it('sets no text-style variables without the editorStyle prop', () => {
    render(
      <ScriptEditor
        session={createWorkspaceSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="hollywood"
      />,
    )
    const root = screen.getByTestId('dl-script-editor')
    expect(root.style.getPropertyValue('--dl-font-size')).toBe('')
  })

  it('makes an unleased scene read-only', () => {
    render(
      <ScriptEditor
        session={createWorkspaceSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="asian"
        lease={null}
      />,
    )
    expect(screen.getByRole('textbox')).toHaveAttribute('contenteditable', 'false')
  })

  it('switches the root format class without mutating the semantic snapshot', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const { rerender } = render(
      <ScriptEditor session={session} episodeId="episode_001" format="hollywood" />,
    )
    expect(screen.getByRole('textbox').closest('.dl-script-editor')).toHaveClass(
      'dl-format-hollywood',
    )

    rerender(<ScriptEditor session={session} episodeId="episode_001" format="asian" />)
    expect(screen.getByRole('textbox').closest('.dl-script-editor')).toHaveClass('dl-format-asian')
    expect(session.exportSnapshot().episodes).toEqual(seedFeatureFilm().episodes)
  })

  it('invokes onSuggestionsChange with a scene-heading suggestion and accepting updates the projection', async () => {
    const store = await openWorkspaceStore('react-suggestions-db')
    const session = createWorkspaceSession(seedFeatureFilm())
    const onSuggestionsChange = vi.fn()
    const editorRef = createRef<Editor | null>()
    render(
      <ScriptEditor
        session={session}
        episodeId="episode_001"
        format="hollywood"
        onSuggestionsChange={onSuggestionsChange}
        editorRef={editorRef}
      />,
    )
    await nextTick()

    // Insert a scene-heading-like line at the start of scene_001's text.
    const editor = editorRef.current!
    let blockOneTextPos = 1
    editor.state.doc.descendants((node, nodePos) => {
      if (node.type.name === 'sceneHeading' && node.attrs.blockId === 'block_001') {
        blockOneTextPos = nodePos + 1
        return false
      }
      return true
    })
    editor.commands.insertContentAt(blockOneTextPos, '内景. 新码头仓库 - 夜')
    await nextTick()

    expect(onSuggestionsChange).toHaveBeenCalled()
    const calls = onSuggestionsChange.mock.calls
    const last = calls[calls.length - 1]?.[0] as readonly ParserSuggestion[] | undefined
    const heading = last?.find((item) => item.kind === 'createSceneHeading')
    expect(heading).toBeDefined()
    if (!heading) throw new Error('expected a createSceneHeading suggestion')

    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const before = session.getEpisodeProjection(dictionary, 'episode_001').scenes.length
    await acceptSuggestion(session, dictionary, heading, store)
    expect(session.getEpisodeProjection(dictionary, 'episode_001').scenes.length).toBe(before + 1)
  })

  it('does not re-render a selection subscriber when an unrelated scene text block changes', async () => {
    const sessionA = createWorkspaceSession(seedFeatureFilm())
    const sessionB = createWorkspaceSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session: sessionA,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const renders = { count: 0 }
    function SceneLabel() {
      renders.count += 1
      const sceneId = useEditorState({
        editor,
        selector: ({ editor }) => findCurrentScene(editor)?.sceneId ?? null,
      })
      return <div data-testid="scene-label">{sceneId}</div>
    }
    render(<SceneLabel />)
    await nextTick()
    const before = renders.count

    // A replica changes an unrelated block; the local editor receives it as an import.
    sessionB.transaction(() => {
      sessionB.setBlockText('block_006', '一只灰猫从门缝里探出头来。')
    }, 'test:unrelated-change')
    sessionA.importUpdate(sessionB.exportUpdate())
    await nextTick()

    expect(renders.count).toBe(before)
  })
})

describe('paper style injection', () => {
  it('applies the registered paper class/style to the sheet wrapper', async () => {
    const unregister = registerScriptComponents({
      paper: {
        className: 'my-paper',
        style: { backgroundImage: 'url(/paper-texture.png)', backgroundColor: 'rgb(253, 253, 251)' },
      },
    })
    render(
      <ScriptEditor
        session={createWorkspaceSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="hollywood"
      />,
    )
    const paper = await screen.findByTestId('dl-paper')
    expect(paper).toHaveClass('dl-paper my-paper')
    expect(paper).toHaveStyle({
      backgroundImage: 'url(/paper-texture.png)',
      backgroundColor: 'rgb(253, 253, 251)',
    })
    unregister()
  })

  it('renders an unstyled sheet when no paper is registered', async () => {
    render(
      <ScriptEditor
        session={createWorkspaceSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="hollywood"
      />,
    )
    const paper = await screen.findByTestId('dl-paper')
    expect(paper).toHaveClass('dl-paper')
    expect(paper.className).toBe('dl-paper')
  })
})
