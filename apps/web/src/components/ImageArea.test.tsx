import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageArea, type ImagePreviewEdit } from './ImageArea.js'

const main = { url: '/api/dramas/drama/assets/main', alt: '形象图', role: 'frontal' } as const
const look = { url: '/api/dramas/drama/assets/look', alt: '定妆照', role: 'reference' } as const

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function openPreview() {
  fireEvent.doubleClick(within(screen.getByTestId('image-area')).getByRole('img'))
  return within(screen.getByTestId('image-preview-overlay'))
}

test('普通图片预览保留原有按钮', () => {
  render(<ImageArea imageUrl={main.url} alt={main.alt} />)
  const preview = openPreview()

  expect(preview.queryByRole('button', { name: '编辑图片' })).toBeNull()
  expect(preview.getByRole('button', { name: '加入媒体集' })).toBeEnabled()
  expect(preview.getByRole('link', { name: '下载图片' })).toHaveAttribute('href', main.url)
  expect(preview.getByRole('button', { name: '关闭预览' })).toBeEnabled()
  expect(preview.getByRole('img', { name: main.alt })).toHaveClass('sm:max-w-[calc(100dvw-15.75rem)]')
})

test('图片预览的右键保留浏览器菜单且不触发卡片菜单', () => {
  let cardMenuOpened = false
  render(
    <div onContextMenu={(event) => { event.preventDefault(); cardMenuOpened = true }}>
      <ImageArea imageUrl={main.url} alt={main.alt} />
    </div>,
  )
  const preview = openPreview()

  expect(fireEvent.contextMenu(preview.getByRole('img', { name: main.alt }))).toBe(true)
  expect(cardMenuOpened).toBe(false)
})

test('图片预览按屏幕居中，工具栏和画廊留白不参与图片布局', () => {
  render(<ImageArea imageUrl={main.url} alt={main.alt} previewImages={[main, look]} />)
  const preview = openPreview()
  const overlay = screen.getByTestId('image-preview-overlay')
  const image = preview.getByRole('img', { name: main.alt })
  const close = preview.getByRole('button', { name: '关闭预览' })

  expect(overlay).toHaveClass('p-4', 'sm:p-8', 'pb-20', 'sm:pb-8')
  expect(overlay).not.toHaveClass('pt-12')
  expect(overlay).not.toHaveClass('sm:pl-20', 'sm:pr-36')
  expect(image).toHaveClass(
    'max-w-[calc(100dvw-2rem)]',
    'sm:max-w-[calc(100dvw-17.75rem)]',
    'object-contain',
  )
  expect(close.parentElement).toHaveClass(
    'absolute',
    'bottom-full',
    'sm:left-full',
    'sm:flex-col',
  )
})

test('编辑当前图库图片时锁定翻页，生成过程中允许关闭并再次查看', async () => {
  let finish!: () => void
  const submit = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
  const resolve = vi.fn((image) => image.role === 'reference' ? submit : undefined)
  const previewEdit: ImagePreviewEdit = { busy: false, resolve }
  const ui = (busy: boolean, reference: { url: string; alt: string; role: 'reference' } = look) => (
    <ImageArea imageUrl={main.url} alt={main.alt} previewImages={[main, reference]} previewEdit={{ ...previewEdit, busy }} />
  )
  const { rerender } = render(ui(false))
  let preview = openPreview()
  fireEvent.keyDown(document, { key: 'ArrowRight' })

  const edit = preview.getByRole('button', { name: '编辑图片' })
  const collect = preview.getByRole('button', { name: '加入媒体集' })
  const download = preview.getByRole('link', { name: '下载图片' })
  const close = preview.getByRole('button', { name: '关闭预览' })
  expect(Array.from(edit.parentElement!.children)).toEqual([edit, collect, download, close])

  fireEvent.click(edit)
  expect(preview.getByRole('button', { name: '返回预览' })).toBeEnabled()
  fireEvent.keyDown(document, { key: 'ArrowLeft' })
  expect(preview.getByRole('img', { name: look.alt })).toHaveAttribute('src', look.url)

  fireEvent.click(preview.getByRole('button', { name: '返回预览' }))
  expect(preview.queryByRole('textbox')).toBeNull()
  fireEvent.click(preview.getByRole('button', { name: '编辑图片' }))
  fireEvent.change(preview.getByRole('textbox'), { target: { value: ' 换成蓝色外套 ' } })
  fireEvent.click(preview.getByRole('button', { name: '生成图片' }))
  expect(submit).toHaveBeenCalledOnce()
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ prompt: '换成蓝色外套', mask: undefined }))
  expect(preview.queryByRole('textbox')).toBeNull()

  rerender(ui(true))
  expect(preview.getByTestId('media-busy')).toHaveAttribute('data-busy', 'true')
  fireEvent.click(close)
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
  expect(submit).toHaveBeenCalledOnce()

  preview = openPreview()
  expect(preview.getByTestId('media-busy')).toHaveAttribute('data-busy', 'true')
  await act(async () => finish())
  rerender(ui(false))
  expect(preview.getByTestId('media-busy')).toHaveAttribute('data-busy', 'false')

  fireEvent.keyDown(document, { key: 'ArrowRight' })
  const updated = { ...look, url: '/api/dramas/drama/assets/look-edited' }
  rerender(ui(false, updated))
  expect(preview.getByRole('img', { name: look.alt })).toHaveAttribute('src', updated.url)
})
