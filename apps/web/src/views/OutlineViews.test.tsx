import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { beforeEach, expect, test, vi } from 'vitest'
import type { EpisodeId } from '@dreamloom/script-core'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import { initI18n } from '../i18n/index.js'
import { FilmBlueprintView } from './FilmBlueprintView.js'
import { SeriesOutlineView } from './SeriesOutlineView.js'
import { OutlineMarkdownEditor } from '../outline/OutlineMarkdownEditor.js'
import {
  createFilmBeat,
  getFilmBlueprint,
  listEpisodeOutlines,
  reorderFilmBeats,
  saveEpisodeOutline,
  saveFilmBlueprint,
  updateFilmBeat,
} from '../outline/api.js'
import type { FilmBeat } from '../outline/api.js'

vi.mock('../outline/api.js', () => ({
  listEpisodeOutlines: vi.fn(),
  saveEpisodeOutline: vi.fn(),
  deleteEpisodeOutline: vi.fn(),
  getFilmBlueprint: vi.fn(),
  saveFilmBlueprint: vi.fn(),
  createFilmBeat: vi.fn(),
  updateFilmBeat: vi.fn(),
  deleteFilmBeat: vi.fn(),
  reorderFilmBeats: vi.fn(),
}))

const beat = (id: string, title: string, sortOrder: number): FilmBeat => ({
  id,
  actLabel: '第一幕',
  sortOrder,
  title,
  summary: '',
  beatType: null,
  approxMinute: null,
  createdAt: 0,
  updatedAt: 0,
})

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
  vi.mocked(listEpisodeOutlines).mockResolvedValue([])
  vi.mocked(saveEpisodeOutline).mockResolvedValue(undefined)
  vi.mocked(getFilmBlueprint).mockResolvedValue({ blueprint: null, beats: [] })
  vi.mocked(saveFilmBlueprint).mockResolvedValue(undefined)
  vi.mocked(updateFilmBeat).mockImplementation(async (_dramaId, beatId, patch) => ({
    ...beat(beatId, '', 1),
    ...patch,
  }))
  vi.mocked(reorderFilmBeats).mockResolvedValue(undefined)
  vi.mocked(createFilmBeat).mockResolvedValue(beat('beat_new', '新节拍', 3))
})

function renderWithRuntime(ui: React.ReactNode) {
  const runtime = createTestRuntime()
  return render(
    <AppRuntimeContext.Provider value={runtime}>{ui}</AppRuntimeContext.Provider>,
  )
}

test('电影蓝图概览修改后自动保存', async () => {
  renderWithRuntime(<FilmBlueprintView medium="film" />)

  fireEvent.change(await screen.findByLabelText('故事承诺 · 一句话'), {
    target: { value: '一块旧怀表把三个人带回同一个雨夜。' },
  })

  await waitFor(
    () => expect(saveFilmBlueprint).toHaveBeenCalledWith(
      'dreamloom',
      {
        logline: '一块旧怀表把三个人带回同一个雨夜。',
        synopsis: '',
        runtimeMinutes: null,
      },
    ),
    { timeout: 2000 },
  )
})

test('电影节拍可编辑、排序与新增', async () => {
  vi.mocked(getFilmBlueprint).mockResolvedValue({
    blueprint: null,
    beats: [beat('beat_1', '开场', 1), beat('beat_2', '催化', 2)],
  })
  renderWithRuntime(<FilmBlueprintView medium="film" />)

  const first = await screen.findByTestId('film-beat-beat_1')
  fireEvent.change(within(first).getByLabelText('节拍标题'), {
    target: { value: '雨夜开场' },
  })
  await waitFor(
    () => expect(updateFilmBeat).toHaveBeenCalledWith(
      'dreamloom',
      'beat_1',
      { title: '雨夜开场' },
    ),
    { timeout: 2000 },
  )

  fireEvent.click(within(first).getByRole('button', { name: '下移节拍' }))
  expect(reorderFilmBeats).toHaveBeenCalledWith('dreamloom', ['beat_2', 'beat_1'])

  fireEvent.click(screen.getByRole('button', { name: '添加节拍' }))
  await waitFor(() => expect(createFilmBeat).toHaveBeenCalledWith(
    'dreamloom',
    { actLabel: '第一幕', title: '新节拍', summary: '' },
  ))
  expect(await screen.findByTestId('film-beat-beat_new')).toBeInTheDocument()
})

test('快速离开电影蓝图时仍保存正在编辑的节拍', async () => {
  vi.mocked(getFilmBlueprint).mockResolvedValue({
    blueprint: null,
    beats: [beat('beat_1', '开场', 1)],
  })
  const view = renderWithRuntime(<FilmBlueprintView medium="film" />)

  const first = await screen.findByTestId('film-beat-beat_1')
  fireEvent.change(within(first).getByLabelText('节拍标题'), {
    target: { value: '雨夜站台' },
  })
  view.unmount()

  await waitFor(() => expect(updateFilmBeat).toHaveBeenCalledWith(
    'dreamloom',
    'beat_1',
    { title: '雨夜站台' },
  ))
})

test('已有大纲直接进入纸张编辑，不显示常驻格式工具栏', async () => {
  vi.mocked(listEpisodeOutlines).mockResolvedValue([{
    episodeId: 'episode_001',
    synopsis: '## 雨夜码头\n\n旧大纲',
    durationMinutes: null,
    createdAt: 0,
    updatedAt: 0,
  }])
  renderWithRuntime(<SeriesOutlineView episodeId={'episode_001' as EpisodeId} />)

  const page = await screen.findByTestId('series-outline-episode_001')
  const editor = within(page).getByRole('textbox', { name: '本集故事' })
  expect(within(editor).getByRole('heading', { level: 2 })).toHaveTextContent('雨夜码头')
  expect(page.querySelector('[data-testid="outline-paper"]')).not.toBeNull()
  expect(within(page).queryByRole('button', { name: '加粗' })).not.toBeInTheDocument()
  expect(within(page).queryByRole('button', { name: /^编辑$/ })).not.toBeInTheDocument()
  expect(within(page).queryByLabelText('时长（分钟，可选）')).not.toBeInTheDocument()
  expect(within(page).queryByRole('button', { name: 'Markdown 源码' })).not.toBeInTheDocument()
  expect(within(page).queryByRole('button', { name: '进入剧本' })).not.toBeInTheDocument()
  expect(page.firstElementChild).toBe(page.querySelector('[data-testid="outline-paper"]'))
  const documentTitle = within(page).getByTestId('outline-document-title')
  expect(documentTitle).toHaveTextContent('暗河 - 暗河')
  expect(documentTitle).toHaveAttribute('contenteditable', 'false')
  expect(editor).not.toContainElement(documentTitle)
})

test('选择文本后可从浮动工具条切换标题并保留 Markdown', async () => {
  let editor: Editor | null = null
  const onChange = vi.fn()
  render(
    <OutlineMarkdownEditor
      value="雨夜码头"
      sourceMode={false}
      onChange={onChange}
      onBlur={() => {}}
      onEditorReady={(instance) => { editor = instance }}
    />,
  )
  await waitFor(() => expect(editor).not.toBeNull())
  act(() => {
    editor!.commands.focus()
    editor!.commands.setTextSelection(TextSelection.create(editor!.state.doc, 1, 5))
  })
  fireEvent.click(await screen.findByRole('button', { name: '段落类型' }))
  expect(screen.getByRole('toolbar', { name: '文本格式' })).toBeInTheDocument()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'H1' }))

  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('雨夜码头')
  expect(onChange).toHaveBeenLastCalledWith('# 雨夜码头')
})

test('选中文本后插入分割线不会替换原正文', async () => {
  let editor: Editor | null = null
  const onChange = vi.fn()
  render(
    <OutlineMarkdownEditor
      value="雨夜码头"
      sourceMode={false}
      onChange={onChange}
      onBlur={() => {}}
      onEditorReady={(instance) => { editor = instance }}
    />,
  )
  await waitFor(() => expect(editor).not.toBeNull())
  act(() => {
    editor!.commands.focus()
    editor!.commands.setTextSelection(TextSelection.create(editor!.state.doc, 1, 5))
  })
  fireEvent.click(await screen.findByRole('button', { name: '分割线' }))

  expect(screen.getByRole('separator')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: '本集故事' })).toHaveTextContent('雨夜码头')
  expect(onChange).toHaveBeenLastCalledWith('雨夜码头\n\n---')
})
