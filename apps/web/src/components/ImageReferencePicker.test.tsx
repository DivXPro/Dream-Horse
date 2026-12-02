import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { ReferenceImage } from '../imagegen/reference-catalog.js'
import { ImageReferencePicker } from './ImageReferencePicker.js'

const storyPath = [{ id: 'scene-1', label: '雨夜' }]
const storyboard: ReferenceImage = {
  assetId: 'frame',
  title: '分镜草图',
  detail: '同场分镜',
  source: 'storyboard',
  path: storyPath,
}
const room: ReferenceImage = {
  assetId: 'room',
  title: '雨夜房间',
  source: 'media',
  path: [{ id: 'sets', label: '布景' }, { id: 'night', label: '夜景' }],
}
const character: ReferenceImage = {
  assetId: 'portrait',
  title: '主角立绘',
  source: 'character',
  path: [],
}
const duplicate: ReferenceImage = { ...storyboard, title: '草图副本', source: 'media', path: [] }
const original: ReferenceImage = { ...storyboard, assetId: 'original', title: '原图' }

function openPicker({ mediaStatus, emptyNearby = false }: { mediaStatus?: 'error'; emptyNearby?: boolean } = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const onRetryMedia = vi.fn()
  render(
    <ImageReferencePicker
      contextLabel="镜头 1"
      originalAssetId={original.assetId}
      images={[storyboard, room, character, duplicate, original]}
      nearby={emptyNearby ? [] : [{ id: 'neighbors', title: '同场镜头', items: [storyboard, original, room] }]}
      assetUrl={(assetId) => `/assets/${assetId}`}
      references={[]}
      limit={2}
      {...(mediaStatus ? { mediaStatus } : {})}
      onRetryMedia={onRetryMedia}
      onConfirm={onConfirm}
      onClose={onClose}
    />,
  )
  return { onClose, onConfirm, onRetryMedia }
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function navigate(name: string) {
  const navigation = screen.getByRole('navigation', { name: '参考图来源' })
  fireEvent.click(within(navigation).getByRole('button', { name }))
}

test('shares the selection limit across sources and local files', () => {
  const { onConfirm } = openPicker()
  expect(screen.getByRole('dialog', { name: '添加参考图' })).toHaveAttribute('data-dl-reference-picker')
  expect(screen.getByRole('button', { name: '原图' })).toBeDisabled()
  click('分镜草图')
  navigate('媒体库')
  expect(screen.getByRole('button', { name: '草图副本' })).toHaveAttribute('aria-pressed', 'true')
  navigate('本地上传')
  const local = new File(['image'], 'local.png', { type: 'image/png' })
  const extra = new File(['image'], 'extra.webp', { type: 'image/webp' })
  fireEvent.change(screen.getByLabelText('选择本地图片'), { target: { files: [local, extra] } })
  navigate('角色形象')
  expect(screen.getByRole('button', { name: '主角立绘' })).toBeDisabled()
  click('预览：主角立绘')
  expect(screen.getByRole('button', { name: '加入参考图' })).toBeDisabled()
  expect(onConfirm).not.toHaveBeenCalled()
  click('添加 2 张')
  expect(onConfirm).toHaveBeenCalledWith([{ kind: 'asset', image: storyboard }, { kind: 'file', file: local }])
})

test('opens a preview without selecting, jumps to the saved nested path, and cancels the draft', () => {
  const { onClose, onConfirm } = openPicker()
  click('预览：雨夜房间')
  expect(screen.getByRole('button', { name: '雨夜房间' })).toHaveAttribute('aria-pressed', 'false')
  click('加入参考图')
  expect(screen.getByRole('button', { name: '雨夜房间' })).toHaveAttribute('aria-pressed', 'true')
  click('移除参考图')
  expect(screen.getByRole('button', { name: '雨夜房间' })).toHaveAttribute('aria-pressed', 'false')
  click('跳转到来源')
  const breadcrumb = () => screen.getByRole('navigation', { name: '当前位置' })
  expect(breadcrumb()).toHaveTextContent('媒体库布景夜景')
  navigate('角色形象')
  navigate('媒体库')
  expect(breadcrumb()).toHaveTextContent('媒体库布景夜景')
  expect(screen.getByRole('button', { name: '雨夜房间' })).toBeInTheDocument()
  click('雨夜房间')
  click('取消')
  expect(onClose).toHaveBeenCalledOnce()
  expect(onConfirm).not.toHaveBeenCalled()
})

test('searches the current folder, then the source, then the entire drama', async () => {
  openPicker()
  const user = userEvent.setup()
  click('预览：雨夜房间')
  click('跳转到来源')
  const search = screen.getByRole('searchbox', { name: '搜索参考图' })
  const searchScope = screen.getByRole('combobox', { name: '搜索范围' })
  fireEvent.change(search, { target: { value: '副本' } })
  expect(screen.queryByRole('button', { name: '草图副本' })).not.toBeInTheDocument()
  await user.click(searchScope)
  await user.click(await screen.findByRole('option', { name: '当前来源' }))
  expect(await screen.findByRole('button', { name: '草图副本' })).toBeInTheDocument()
  fireEvent.change(search, { target: { value: '主角' } })
  expect(screen.queryByRole('button', { name: '主角立绘' })).not.toBeInTheDocument()
  await user.click(searchScope)
  await user.click(await screen.findByRole('option', { name: '整个剧目' }))
  expect(await screen.findByRole('button', { name: '主角立绘' })).toBeInTheDocument()
})

test('blocks confirming a broken selection until it is removed from the tray', () => {
  openPicker()
  click('分镜草图')
  click('雨夜房间')
  const storyboardButton = screen.getByRole('button', { name: '分镜草图' })
  fireEvent.error(storyboardButton.querySelector('img')!)
  expect(storyboardButton).toBeDisabled()
  expect(screen.getByRole('button', { name: '添加 2 张' })).toBeDisabled()
  click('移除：分镜草图')
  expect(screen.getByRole('button', { name: '添加 1 张' })).toBeEnabled()
})

test('opens media from the empty nearby view and retries a media failure', () => {
  const { onRetryMedia } = openPicker({ mediaStatus: 'error', emptyNearby: true })
  const searchScope = screen.getByRole('combobox', { name: '搜索范围' })
  expect(searchScope).toHaveTextContent('整个剧目')
  const nearby = screen.getByRole('region', { name: '就近推荐' })
  fireEvent.click(within(nearby).getByRole('button', { name: '浏览媒体库' }))
  expect(searchScope).toHaveTextContent('当前位置')
  expect(screen.getByRole('alert')).toHaveTextContent('无法加载媒体库')
  click('重试')
  expect(onRetryMedia).toHaveBeenCalledOnce()
  navigate('角色形象')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '主角立绘' })).toBeEnabled()
})
