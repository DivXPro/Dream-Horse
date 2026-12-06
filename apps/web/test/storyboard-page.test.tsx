import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { AGENT_PROMPT_EVENT, type AgentPromptRequest } from '../src/agent/prompt-request.js'
import type { ImageGenJobDto } from '../src/imagegen/api.js'
import { createImageJobStore, ImageJobStoreContext } from '../src/imagegen/imageJobStore.js'
import { StoryboardPage } from '../src/views/StoryboardPage.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
})
afterEach(() => vi.unstubAllGlobals())

const seedShot = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>,
) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  }
  act(() => {
    runtime.session.upsertShot(shot)
  })
  return shot
}

test('tabs are route-driven: clicking a tab writes the storyboard hash', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '镜头表' }))
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/table')
  fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/board')
})

test('a storyboard hash deep link opens the matching tab', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/table'
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
})

test('clicking a board shot jumps to the canvas focused on that card', async () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  const thumbnail = within(screen.getByTestId(`shot-card-${shot.id}`))
  fireEvent.click(thumbnail.getByRole('button', { name: 'SHOT 01-01' }))
  expect(await screen.findByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
  const card = screen.getByTestId(`canvas-card-${shot.id}`)
  expect(card).toHaveTextContent('镜头甲')
  expect(card).toHaveAttribute('data-highlighted', 'true')
  expect(card.querySelector('[data-shot-surface]')).toHaveClass('outline-outline-active')
})

test.each(['右键', '更多'])('分镜板的%s菜单将删除放在末尾，并在确认后仅删除当前镜头', async (entry) => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId="episode_001" />)
  const first = seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  const second = seedShot(runtime, { sceneId: 'scene_001', order: 1 })
  const card = screen.getByTestId(`shot-card-${second.id}`)

  if (entry === '右键') fireEvent.contextMenu(card, { button: 2, clientX: 120, clientY: 80 })
  else fireEvent.click(within(card).getByRole('button', { name: '更多' }))

  const menu = within(await screen.findByRole('menu'))
  const remove = menu.getByRole('menuitem', { name: '删除卡片' })
  expect(menu.getAllByRole('menuitem').at(-1)).toBe(remove)
  expect(menu.queryAllByRole('separator')).toHaveLength(0)
  expect(remove).toHaveClass('hover:text-destructive', 'focus-visible:text-destructive')
  fireEvent.click(remove)

  const confirm = await screen.findByRole('alertdialog', { name: '删除镜头' })
  expect(runtime.session.getShot(second.id)).toBeDefined()
  fireEvent.click(within(confirm).getByRole('button', { name: '确认删除' }))
  expect(runtime.session.getShot(first.id)).toBeDefined()
  expect(runtime.session.getShot(second.id)).toBeUndefined()
  expect(card).not.toBeInTheDocument()
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
})

test('board thumbnails follow image jobs from the shared workspace', () => {
  const runtime = createTestRuntime()
  const shot = seedShot(runtime, { sceneId: 'scene_001', order: 0, assetId: 'asset_original' })
  const config = {
    baseUrl: '/api', dramaId: runtime.dramaId,
    fetchFn: async () => Response.json({ providers: [], defaultProvider: null }),
  }
  const store = createImageJobStore(config)
  render(
    <ImageJobStoreContext.Provider value={store}>
      <AppRuntimeContext.Provider value={{ ...runtime, imageGen: config }}>
        <StoryboardPage episodeId="episode_001" />
      </AppRuntimeContext.Provider>
    </ImageJobStoreContext.Provider>,
  )
  const card = within(screen.getByTestId(`shot-card-${shot.id}`))
  const job: ImageGenJobDto = {
    id: 'board_image_job', dramaId: runtime.dramaId, provider: 'fake', model: null, status: 'queued',
    request: {
      prompt: '开场', mode: 'text_to_image', size: { width: 1024, height: 1024 },
      targetAssetType: 'storyboard_shot', refId: shot.id, referenceAssetIds: [], n: 1, options: {},
    },
    assetIds: null, error: null, createdAt: 1, updatedAt: 1,
  }
  act(() => store.put(job))
  const overlay = card.getByTestId('media-busy')
  expect(overlay).toHaveAttribute('data-busy', 'true')
  expect(card.getByRole('status')).toHaveTextContent('排队中')
  expect(card.getByRole('img')).toHaveAttribute('src', '/api/assets/asset_original')
  act(() => store.put({ ...job, status: 'failed', updatedAt: 2 }))
  expect(card.getByTestId('media-busy')).toBe(overlay)
  expect(overlay).toHaveAttribute('data-busy', 'false')
})

test('clicking a table row jumps to the canvas highlighting the shot', () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByRole('tab', { name: '镜头表' }))
  fireEvent.click(screen.getByText('镜头甲'))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
})

test('clicking 打开 in a scene header jumps to the canvas with that scene', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const strip = screen.getByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '打开' }))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '茶馆后门' })).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')
})

test('素描风格从画布设置，默认开启并按场次保存', () => {
  renderWithRuntime(<StoryboardPage episodeId="episode_001" />)
  const openScene = (sceneId: SceneId) => {
    const strip = within(screen.getByTestId(`scene-strip-${sceneId}`))
    fireEvent.click(strip.getByRole('button', { name: '打开' }))
  }
  const openBoard = () => fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  const sketchSwitch = () => screen.getByRole('switch', { name: '素描风格' })
  expect(screen.queryAllByRole('switch', { name: '素描风格' })).toHaveLength(0)

  openScene('scene_001')
  expect(sketchSwitch()).toBeChecked()
  fireEvent.click(screen.getByText('素描风格'))
  expect(sketchSwitch()).not.toBeChecked()

  openBoard()
  openScene('scene_002')
  expect(sketchSwitch()).toBeChecked()

  openBoard()
  openScene('scene_001')
  expect(sketchSwitch()).not.toBeChecked()
})

test('画布自动分镜随场次切换，并用剧本语言提交给 Agent', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002'
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId="episode_001" />)
  const language = vi.spyOn(runtime.session, 'getContentLanguage').mockReturnValue('en')
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  try {
    fireEvent.click(screen.getByRole('button', { name: '自动分镜' }))
    fireEvent.click(screen.getByRole('button', { name: '上一场' }))
    fireEvent.click(screen.getByRole('button', { name: '自动分镜' }))

    expect(prompts.map((prompt) => prompt.text)).toEqual(['Auto storyboard ', 'Auto storyboard '])
    expect(prompts.map((prompt) => prompt.resourceParts?.[0]?.data)).toMatchObject([
      {
        groupId: 'auto-storyboard:scene_002',
        ref: { kind: 'storyboard', episodeId: 'episode_001', sceneId: 'scene_002' },
      },
      {
        groupId: 'auto-storyboard:scene_001',
        ref: { kind: 'storyboard', episodeId: 'episode_001', sceneId: 'scene_001' },
      },
    ])
  } finally {
    window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
    language.mockRestore()
  }
})

test('a canvas deep link opens the canvas with the URL scene', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002'
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '茶馆后门' })).toBeInTheDocument()
})

test('the canvas deep link supports image inpainting and zoom in the same shot', async () => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:lighting' }
    static revokeObjectURL() {}
  })
  const runtime = createTestRuntime()
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002'
  const upload = vi.spyOn(runtime.assetStore, 'upload').mockResolvedValue({ assetId: 'asset_lighting' })
  const original = seedShot(runtime, {
    sceneId: 'scene_002', order: 0, assetId: 'asset_original', description: '开场',
  })
  seedShot(runtime, { sceneId: 'scene_002', order: 1, assetId: 'asset_neighbor', description: '邻镜' })
  const submit = vi.fn<(request: Record<string, unknown>) => void>()
  runtime.imageGen = {
    baseUrl: '/api',
    dramaId: runtime.dramaId,
    fetchFn: async (url, init) => {
      if (String(url).endsWith('/providers')) {
        return Response.json({
          providers: [{ id: 'openai', capabilities: { modes: ['edit'], maxReferences: 16, supports: { mask: true } } }],
          defaultProvider: 'openai',
        })
      }
      if (init?.method !== 'POST') return Response.json({ jobs: [] })
      const request = JSON.parse(String(init.body))
      submit(request)
      return Response.json({ job: {
        id: 'imgjob_repaint', dramaId: runtime.dramaId, provider: 'openai', model: null,
        status: 'succeeded', request, assetIds: ['asset_repainted'], error: null, createdAt: 1, updatedAt: 2,
      } })
    },
  }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <StoryboardPage episodeId="episode_001" />
    </AppRuntimeContext.Provider>,
  )

  const card = await screen.findByTestId(`canvas-card-${original.id}`)
  const thumbnail = within(card).getByTestId('image-area')
  fireEvent.mouseEnter(thumbnail)
  const action = await within(thumbnail).findByRole('button', { name: '局部重绘' })
  fireEvent.click(action)
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')

  const editor = await screen.findByRole('dialog', { name: '局部重绘' })
  const prompt = within(editor).getByRole('textbox', { name: '局部重绘提示词' })
  const apply = within(editor).getByRole('button', { name: '应用局部重绘' })
  fireEvent.change(prompt, { target: { value: '  ' } })
  expect(apply).toBeDisabled()
  expect(within(editor).queryByRole('group', { name: '画布缩放' })).not.toBeInTheDocument()
  const viewport = within(editor).getByTestId('image-inpaint-viewport')
  const imagePlane = viewport.firstElementChild as HTMLElement
  expect(imagePlane.style.transform).toContain('scale(1)')
  fireEvent.wheel(viewport, { deltaY: -120 })
  const scale = imagePlane.style.transform.match(/scale\(([^)]+)\)/)?.[1]
  expect(Number(scale)).toBeGreaterThan(1)
  expect(editor).toBeInTheDocument()
  const reference = new File(['light'], '傍晚光线.jpg', { type: 'image/jpeg' })
  const addReference = within(editor).getByRole('button', { name: '添加参考图' })
  expect(addReference.querySelectorAll('svg')).toHaveLength(1)
  fireEvent.click(addReference)
  fireEvent.click(await screen.findByRole('menuitem', { name: '直接上传附件' }))
  fireEvent.change(within(editor).getByLabelText('选择本地图片', { selector: 'input' }), { target: { files: [reference] } })
  expect(await within(editor).findByRole('img', { name: reference.name })).toBeInTheDocument()
  fireEvent.click(within(editor).getByRole('button', { name: '添加参考图' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '选择资源' }))
  const picker = within(await screen.findByRole('dialog', { name: '添加参考图' }))
  fireEvent.click(picker.getByRole('button', { name: '镜头 2' }))
  fireEvent.click(picker.getByRole('button', { name: '添加 1 张' }))
  fireEvent.change(prompt, { target: { value: '  换成傍晚的光线  ' } })
  fireEvent.click(apply)

  await waitFor(() => expect(runtime.session.getShot(original.id)).toMatchObject({
    assetId: 'asset_repainted', description: '开场',
  }))
  expect(editor).not.toBeInTheDocument()
  expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    mode: 'edit', prompt: '换成傍晚的光线', referenceAssetIds: ['asset_original', 'asset_lighting', 'asset_neighbor'],
    targetAssetType: 'storyboard_shot', refId: original.id,
    binding: { entity: 'shot', entityId: original.id, sceneId: 'scene_002', expectedAssetId: 'asset_original' },
  }))
  expect(submit.mock.calls[0]![0]).not.toHaveProperty('maskAssetId')
  expect(upload).toHaveBeenCalledExactlyOnceWith(reference, 'production_image')
})

test('entering the canvas without a scene auto-selects the first scene', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas'
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  // The resolved first scene is written back into the URL.
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
  expect(screen.getByRole('heading', { name: '旧货码头' })).toBeInTheDocument()
})

test('the canvas tab restores the last opened scene across tab flips', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const strip = screen.getByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '打开' }))
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')
  // Flip away and back: the canvas reopens the same scene, not the first.
  fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  fireEvent.click(screen.getByRole('tab', { name: '画布' }))
  expect(screen.getByRole('heading', { name: '茶馆后门' })).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')
})
