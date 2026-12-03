import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImageArea } from '../src/components/ImageArea.js'

const renderArea = (over: Partial<Parameters<typeof ImageArea>[0]> = {}) =>
  render(<ImageArea imageUrl={null} alt="SHOT 01" {...over} />)

test('从图片预览把当前套图放进媒体集目录', async () => {
  const user = userEvent.setup()
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({
    directories: [{ id: 'rain', name: '雨夜' }, { id: 'sets', name: '布景' }],
  }), { status: 201 }))
  vi.stubGlobal('fetch', fetch)
  try {
    const source = '/api/dramas/harbor/assets/'
    renderArea({
      imageUrl: source + 'front',
      collectionTitle: '雨衣造型',
      previewImages: [
        { url: source + 'front', alt: '正面照', role: 'frontal' },
        { url: source + 'turn', alt: '三视图', role: 'three_view' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
    fireEvent.click(screen.getByRole('button', { name: '加入媒体集' }))
    const dialog = screen.getByRole('dialog', { name: '加入媒体集' })
    expect(dialog.querySelector('select')).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: '整套图片' }))
    const search = within(dialog).getByRole('searchbox', { name: '搜索目录' })
    await user.type(search, '雨')
    await user.click(await within(dialog).findByRole('button', { name: '雨夜' }))
    expect(within(dialog).queryByRole('button', { name: '布景' })).not.toBeInTheDocument()
    await user.clear(search)
    await user.click(within(dialog).getByRole('button', { name: '布景' }))
    expect(within(dialog).getByRole('button', { name: '雨夜' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(dialog).getByRole('button', { name: '确认收录' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/dramas/harbor/media-library', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        title: '雨衣造型',
        members: [{ assetId: 'front', role: 'frontal' }, { assetId: 'turn', role: 'three_view' }],
        directoryIds: ['rain', 'sets'],
      }),
    })))
  } finally {
    vi.unstubAllGlobals()
  }
})

test('图片版本预览只收录当前显示的素材', async () => {
  const fetch = vi.fn(async () => Response.json({ directories: [] }))
  vi.stubGlobal('fetch', fetch)
  try {
    const source = '/api/dramas/harbor/assets/'
    renderArea({
      imageUrl: source + 'v1',
      previewImages: [{ url: source + 'v1', alt: '版本 1' }, { url: source + 'v2', alt: '版本 2' }],
    })
    fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    fireEvent.click(screen.getByRole('button', { name: '加入媒体集' }))
    const dialog = screen.getByRole('dialog', { name: '加入媒体集' })
    const submit = within(dialog).getByRole('button', { name: '确认收录' })
    await waitFor(() => expect(submit).toBeEnabled())
    expect(within(dialog).queryByLabelText('收录范围')).not.toBeInTheDocument()
    fireEvent.click(submit)
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/dramas/harbor/media-library', expect.objectContaining({
      body: JSON.stringify({ title: '版本 2', members: [{ assetId: 'v2' }] }),
    })))
  } finally {
    vi.unstubAllGlobals()
  }
})

test('新建目录后在收录弹窗中自动选中该目录', async () => {
  const user = userEvent.setup()
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
    ? Response.json({ id: 'new-folder', name: '雨巷' })
    : Response.json({ directories: [] }))
  vi.stubGlobal('fetch', fetch)
  try {
    renderArea({ imageUrl: '/api/dramas/harbor/assets/alley' })
    await user.click(screen.getByRole('button', { name: '预览图片' }))
    await user.click(screen.getByRole('button', { name: '加入媒体集' }))
    const dialog = within(screen.getByRole('dialog', { name: '加入媒体集' }))
    const create = dialog.getByRole('button', { name: '新建目录' })
    await waitFor(() => expect(create).toBeEnabled())
    await user.click(create)
    await user.type(dialog.getByLabelText('目录名称'), '雨巷')
    await user.click(dialog.getByRole('button', { name: '保存' }))
    const directory = await dialog.findByRole('button', { name: '雨巷' })
    expect(directory).toHaveAttribute('aria-pressed', 'true')
    await user.click(dialog.getByRole('button', { name: '确认收录' }))
    expect(fetch).toHaveBeenCalledWith('/api/dramas/harbor/media-library', expect.objectContaining({
      body: JSON.stringify({ title: 'SHOT 01', members: [{ assetId: 'alley' }], directoryIds: ['new-folder'] }),
    }))
  } finally {
    vi.unstubAllGlobals()
  }
})

test('placeholder shows when there is no image; default and custom text', () => {
  const { rerender } = renderArea()
  expect(screen.getByText('尚无分镜图')).toBeInTheDocument()

  rerender(<ImageArea imageUrl={null} alt="海报" placeholder="还没有海报" />)
  expect(screen.getByText('还没有海报')).toBeInTheDocument()
})

test('renders the image with its alt text when imageUrl is given', () => {
  renderArea({ imageUrl: '/api/assets/asset_1' })
  expect(screen.getByRole('img', { name: 'SHOT 01' })).toHaveAttribute(
    'src',
    '/api/assets/asset_1',
  )
  expect(screen.queryByText('尚无分镜图')).not.toBeInTheDocument()
})

test('badge and actions slots overlay the area', () => {
  renderArea({
    badge: <span data-testid="badge-slot">SHOT 01</span>,
    actions: <button type="button" data-testid="action-slot">上传</button>,
  })
  const area = screen.getByTestId('image-area')
  expect(within(area).getByTestId('badge-slot')).toBeInTheDocument()
  expect(within(area).getByTestId('action-slot')).toBeInTheDocument()
})

test('caller positioning overrides the default relative positioning', () => {
  renderArea({ className: 'absolute inset-0' })
  const area = screen.getByTestId('image-area')
  expect(area).toHaveClass('absolute', 'inset-0')
  expect(area).not.toHaveClass('relative')
})

test('area click forwards to onClick', () => {
  const onClick = vi.fn()
  renderArea({ onClick })
  fireEvent.click(screen.getByTestId('image-area'))
  expect(onClick).toHaveBeenCalledTimes(1)
})

test('preview button only appears when an image exists', () => {
  const { rerender } = renderArea()
  expect(screen.queryByRole('button', { name: '预览图片' })).not.toBeInTheDocument()

  rerender(<ImageArea imageUrl="/api/assets/asset_1" alt="SHOT 01" />)
  expect(screen.getByRole('button', { name: '预览图片' })).toBeInTheDocument()
})

test('preview uses the image area as its hover and focus surface', () => {
  renderArea({ imageUrl: '/api/assets/asset_1' })
  expect(screen.getByTestId('image-area')).toHaveClass('group/image-actions')
  expect(screen.getByRole('button', { name: '预览图片' })).toHaveClass('image-hover-action')
})

test('preview button shows its action-name tooltip on hover', async () => {
  const user = userEvent.setup()
  renderArea({ imageUrl: '/api/assets/asset_1' })
  await user.hover(screen.getByRole('button', { name: '预览图片' }))

  expect(await screen.findByRole('tooltip')).toHaveTextContent('预览图片')
})

test('preview download link does not emit a native button warning', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    renderArea({ imageUrl: '/api/assets/asset_1' })
    fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
    const nativeButtonWarnings = error.mock.calls.filter((args) =>
      args.some((value) => String(value).includes('nativeButton')),
    )
    expect(nativeButtonWarnings).toEqual([])
  } finally {
    error.mockRestore()
  }
})

test('lightbox has download and close buttons beside the image; img/toolbar clicks do not close', async () => {
  renderArea({ imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = screen.getByTestId('image-preview-overlay')

  const download = within(overlay).getByRole('link', { name: '下载图片' })
  expect(download).toHaveAttribute('href', '/api/assets/asset_1')
  expect(download).toHaveAttribute('download')

  // Clicks on the image itself or the toolbar never dismiss the preview.
  fireEvent.click(within(overlay).getByRole('img', { name: 'SHOT 01' }))
  fireEvent.click(download)
  expect(screen.getByTestId('image-preview-overlay')).toBeInTheDocument()

  fireEvent.click(within(overlay).getByRole('button', { name: '关闭预览' }))
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
})

test('closing transitions out: image shrinks back to the card rect, overlay fades', async () => {
  const rect = (x: number, y: number, width: number, height: number) =>
    ({
      x, y, width, height,
      top: y, left: x, right: x + width, bottom: y + height,
      toJSON: () => ({}),
    }) as DOMRect
  const spy = vi
    .spyOn(HTMLImageElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLImageElement) {
      return this.closest('[data-testid="image-preview-overlay"]')
        ? rect(300, 160, 800, 450) // lightbox target
        : rect(40, 80, 320, 180) // card image
    })

  renderArea({ imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  const overlay = screen.getByTestId('image-preview-overlay')
  const overlayImg = within(overlay).getByRole('img', { name: 'SHOT 01' })
  fireEvent.click(within(overlay).getByRole('button', { name: '关闭预览' }))

  // Still mounted, but transitioning back: transform heads to the card rect…
  expect(overlayImg.style.transform).toContain('translate(')
  expect(overlayImg.style.transform).toContain('scale(')
  expect(overlayImg.style.transition).toContain('transform')
  // …and the backdrop fades out.
  expect(overlay).toHaveStyle({ opacity: '0' })

  // Unmounts only after the transition has had time to play.
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
  spy.mockRestore()
})

test('preview expands from the card image position (FLIP)', async () => {
  const rect = (x: number, y: number, width: number, height: number) =>
    ({
      x, y, width, height,
      top: y, left: x, right: x + width, bottom: y + height,
      toJSON: () => ({}),
    }) as DOMRect
  const spy = vi
    .spyOn(HTMLImageElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLImageElement) {
      return this.closest('[data-testid="image-preview-overlay"]')
        ? rect(300, 160, 800, 450) // lightbox target
        : rect(40, 80, 320, 180) // card image
    })

  renderArea({ imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlayImg = within(screen.getByTestId('image-preview-overlay')).getByRole('img', {
    name: 'SHOT 01',
  })

  // First frame: translated + scaled back onto the card image's rect…
  expect(overlayImg.style.transform).toContain('translate(')
  expect(overlayImg.style.transform).toContain('scale(')

  // …then transitioned to identity on the next frame.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  expect(overlayImg.style.transform).toBe('')
  expect(overlayImg.style.transition).toContain('transform')
  spy.mockRestore()
})

test('preview opens a lightbox overlay; backdrop click and Escape close it', async () => {
  const onClick = vi.fn()
  renderArea({ imageUrl: '/api/assets/asset_1', onClick })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))

  // The preview does not count as an area click (no canvas navigation).
  expect(onClick).not.toHaveBeenCalled()
  const overlay = screen.getByTestId('image-preview-overlay')
  expect(within(overlay).getByRole('img', { name: 'SHOT 01' })).toHaveAttribute(
    'src',
    '/api/assets/asset_1',
  )

  fireEvent.click(within(overlay).getByTestId('image-preview-backdrop'))
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
  expect(onClick).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
})

test('preview keeps Tab and Shift+Tab inside and returns focus on keyboard exit', async () => {
  const user = userEvent.setup()
  render(
    <>
      <ImageArea imageUrl="/api/assets/asset_1" alt="SHOT 01" />
      <button type="button">后台按钮</button>
    </>,
  )
  const trigger = screen.getByRole('button', { name: '预览图片' })
  await user.click(trigger)
  const overlay = screen.getByTestId('image-preview-overlay')
  await waitFor(() => expect(overlay).toContainElement(document.activeElement as HTMLElement))

  for (const shift of [false, false, false, true, true, true]) {
    await user.tab({ shift })
    await waitFor(() => expect(overlay).toContainElement(document.activeElement as HTMLElement))
  }

  await user.keyboard('{Escape}')
  await waitFor(() => expect(overlay).not.toBeInTheDocument())
  expect(trigger).toHaveFocus()
})

test.each(['button', 'backdrop'])('pointer exit via %s leaves the preview trigger unfocused', async (target) => {
  const user = userEvent.setup()
  renderArea({ imageUrl: '/api/assets/asset_1' })
  const trigger = screen.getByRole('button', { name: '预览图片' })
  await user.click(trigger)
  const overlay = screen.getByTestId('image-preview-overlay')
  await user.click(target === 'button'
    ? within(overlay).getByRole('button', { name: '关闭预览' })
    : within(overlay).getByTestId('image-preview-backdrop'))
  await waitFor(() => expect(overlay).not.toBeInTheDocument())
  expect(trigger).not.toHaveFocus()
})

const previewImages = [
  { url: '/api/assets/avatar', alt: '形象图' },
  { url: '/api/assets/styling', alt: '定妆照' },
  { url: '/api/assets/three-view', alt: '三视图' },
] as const

test('preview starts at the clicked image, navigates both ways, and stops at the boundaries', async () => {
  renderArea({ imageUrl: '/api/assets/styling', alt: '定妆照', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = await screen.findByTestId('image-preview-overlay')

  expect(within(overlay).getByRole('img', { name: '定妆照' })).toHaveAttribute(
    'src',
    '/api/assets/styling',
  )
  const previous = within(overlay).getByRole('button', { name: '上一张图片' })
  const next = within(overlay).getByRole('button', { name: '下一张图片' })
  expect(previous).toBeEnabled()
  expect(next).toBeEnabled()

  fireEvent.click(next)
  expect(within(overlay).getByRole('img', { name: '三视图' })).toHaveAttribute(
    'src',
    '/api/assets/three-view',
  )
  expect(next).toBeDisabled()
  expect(within(overlay).getByRole('link', { name: '下载图片' })).toHaveAttribute(
    'href',
    '/api/assets/three-view',
  )

  fireEvent.click(previous)
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'ArrowLeft' })
  expect(within(overlay).getByRole('img', { name: '形象图' })).toBeInTheDocument()
  expect(previous).toBeDisabled()
  fireEvent.keyDown(document, { key: 'ArrowLeft' })
  expect(within(overlay).getByRole('img', { name: '形象图' })).toBeInTheDocument()

  fireEvent.keyDown(document, { key: 'ArrowRight' })
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
})

test('single-image preview has no navigation buttons', () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages: [previewImages[0]] })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  expect(screen.queryByRole('button', { name: '上一张图片' })).toBeNull()
  expect(screen.queryByRole('button', { name: '下一张图片' })).toBeNull()
})

test('disabled navigation keeps the preview open until the backdrop is clicked', async () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = await screen.findByTestId('image-preview-overlay')
  const previous = within(overlay).getByRole('button', { name: '上一张图片' })
  const next = within(overlay).getByRole('button', { name: '下一张图片' })

  expect(previous).toBeDisabled()
  fireEvent.click(previous)
  expect(screen.getByTestId('image-preview-overlay')).toBeInTheDocument()

  fireEvent.click(next)
  fireEvent.click(next)
  expect(next).toBeDisabled()
  fireEvent.click(next)
  expect(screen.getByTestId('image-preview-overlay')).toBeInTheDocument()

  fireEvent.click(within(overlay).getByTestId('image-preview-backdrop'))
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
})

test('preview controls have a 48px click target', () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  for (const label of ['上一张图片', '下一张图片', '下载图片', '关闭预览']) {
    expect(screen.getByLabelText(label)).toHaveClass('size-12', 'rounded-full')
  }
})

test.each(['编辑图片', '加入媒体集', '下载图片', '关闭预览'])('places the %s tooltip to the right of the preview toolbar', async (label) => {
  const user = userEvent.setup()
  const main = { url: '/api/dramas/harbor/assets/main', alt: '正面照' }
  renderArea({
    imageUrl: main.url,
    previewImages: [main, { url: '/api/dramas/harbor/assets/top', alt: '俯视图' }],
    previewEdit: { busy: false, resolve: () => async () => {} },
  })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  await user.hover(within(screen.getByTestId('image-preview-overlay')).getByLabelText(label))

  expect(await screen.findByRole('tooltip', { name: label })).toHaveAttribute('data-side', 'right')
})

// 命中区回归:圆角只做视觉,方形伪元素铺满按钮;禁用态也保留指针事件。
// 否则圆角外侧/禁用按钮上的点击会穿透到背景遮罩,把预览关掉(jsdom 不跑
// 命中测试,只有真实浏览器能验证,这里固定住这两条 class 契约)。
test('gallery navigation buttons keep the full square hit area above the backdrop', () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const previous = screen.getByRole('button', { name: '上一张图片' })
  const next = screen.getByRole('button', { name: '下一张图片' })
  for (const button of [previous, next]) {
    expect(button).toHaveClass('rounded-full', 'after:absolute', 'after:-inset-px')
    expect(button).toHaveClass('disabled:pointer-events-auto')
    expect(button).toHaveClass('z-10')
    expect(button).not.toHaveAttribute('data-slot', 'tooltip-trigger')
  }
})

// 按压不位移:Button 基础样式在 :active 时改 translate,若居中仍用
// -translate-y-1/2,按下瞬间按钮会跳掉半截。居中改走 inset-y-0 my-auto,
// 再用 active:…translate-y-0 把这条按压位移归零。
test('gallery navigation buttons do not shift while pressed', () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const previous = screen.getByRole('button', { name: '上一张图片' })
  const next = screen.getByRole('button', { name: '下一张图片' })
  for (const button of [previous, next]) {
    expect(button).toHaveClass('bottom-4', 'sm:inset-y-0', 'sm:my-auto')
    expect(button).toHaveClass('active:not-aria-[haspopup]:translate-y-0')
    expect(button).not.toHaveClass('-translate-y-1/2')
    expect(button).not.toHaveClass('top-1/2')
  }
})

// 遮罩恒为黑色,控件底色用白色透明层而不是 background 主题 token:暗色主题下
// --background 接近纯黑,/10 叠在黑底上看不见按钮轮廓。
test('preview controls are visible at rest, not only on hover', () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  for (const label of ['上一张图片', '下一张图片', '下载图片', '关闭预览']) {
    const control = screen.getByLabelText(label)
    expect(control).toHaveClass('bg-white/20')
    expect(control).not.toHaveClass('bg-background/10')
  }
})

test('gallery update keeps the current image by url when an earlier item is removed', () => {
  const { rerender } = renderArea({
    imageUrl: '/api/assets/styling',
    alt: '定妆照',
    previewImages,
  })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = screen.getByTestId('image-preview-overlay')
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()

  rerender(
    <ImageArea
      imageUrl="/api/assets/styling"
      alt="定妆照"
      previewImages={[previewImages[1], previewImages[2]]}
    />,
  )
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toHaveAttribute(
    'src',
    '/api/assets/styling',
  )
})

test('gallery update falls back to the card image when the current item is removed', () => {
  const { rerender } = renderArea({
    imageUrl: '/api/assets/avatar',
    alt: '形象图',
    previewImages,
  })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  fireEvent.keyDown(document, { key: 'ArrowRight' }) // 形象图 -> 定妆照
  const overlay = screen.getByTestId('image-preview-overlay')
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()

  rerender(
    <ImageArea
      imageUrl="/api/assets/avatar"
      alt="形象图"
      previewImages={[previewImages[0], previewImages[2]]}
    />,
  )
  expect(within(overlay).getByRole('img', { name: '形象图' })).toHaveAttribute(
    'src',
    '/api/assets/avatar',
  )
})

test('gallery update falls back to the first item when the current and card images are gone', () => {
  const { rerender } = renderArea({
    imageUrl: '/api/assets/styling',
    alt: '定妆照',
    previewImages,
  })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = screen.getByTestId('image-preview-overlay')
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()

  rerender(
    <ImageArea
      imageUrl="/api/assets/styling"
      alt="定妆照"
      previewImages={[previewImages[0], previewImages[2]]}
    />,
  )
  expect(within(overlay).getByRole('img', { name: '形象图' })).toHaveAttribute(
    'src',
    '/api/assets/avatar',
  )
})

test('arrow keys respect the shrunk gallery boundary immediately', () => {
  const { rerender } = renderArea({
    imageUrl: '/api/assets/styling',
    alt: '定妆照',
    previewImages,
  })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = screen.getByTestId('image-preview-overlay')
  const next = within(overlay).getByRole('button', { name: '下一张图片' })

  rerender(
    <ImageArea
      imageUrl="/api/assets/styling"
      alt="定妆照"
      previewImages={[previewImages[0], previewImages[1]]}
    />,
  )
  expect(next).toBeDisabled()

  fireEvent.keyDown(document, { key: 'ArrowRight' })
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()
  expect(next).toBeDisabled()

  fireEvent.keyDown(document, { key: 'ArrowLeft' })
  expect(within(overlay).getByRole('img', { name: '形象图' })).toBeInTheDocument()
})
