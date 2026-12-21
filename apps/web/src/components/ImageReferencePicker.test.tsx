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

function openPicker({ mediaStatus, emptyNearby = false, extraImages = [] }: {
  mediaStatus?: 'error'
  emptyNearby?: boolean
  extraImages?: ReferenceImage[]
} = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const onRetryMedia = vi.fn()
  render(
    <ImageReferencePicker
      contextLabel="镜头 1"
      originalAssetId={original.assetId}
      images={[storyboard, room, character, duplicate, original, ...extraImages]}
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

test('shares the selection limit across resource sources', () => {
  const { onConfirm } = openPicker()
  const dialog = screen.getByRole('dialog', { name: '添加参考图' })
  expect(dialog).toHaveAttribute('data-dl-reference-picker')
  expect(within(dialog).queryByRole('button', { name: '本地上传' })).not.toBeInTheDocument()
  expect(within(dialog).queryByLabelText('选择本地图片')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '原图' })).toBeDisabled()
  click('分镜草图')
  click('雨夜房间')
  navigate('媒体库')
  expect(screen.getByRole('button', { name: '草图副本' })).toHaveAttribute('aria-pressed', 'true')
  navigate('角色形象')
  expect(screen.getByRole('button', { name: '主角立绘' })).toBeDisabled()
  click('预览：主角立绘')
  const add = screen.getByRole('button', { name: '加入参考图' })
  expect(add).toBeDisabled()
  expect(add.querySelectorAll('svg')).toHaveLength(1)
  expect(onConfirm).not.toHaveBeenCalled()
  click('添加 2 张')
  expect(onConfirm).toHaveBeenCalledWith([storyboard, room])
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

test('browses and selects this drama’s sets and props in separate sources', () => {
  const set: ReferenceImage = { assetId: 'courtyard', title: '院落', source: 'set', path: [{ id: 'outdoors', label: '外景' }] }
  const otherSet: ReferenceImage = { assetId: 'hall', title: '大厅', source: 'set', path: [{ id: 'indoors', label: '内景' }] }
  const prop: ReferenceImage = { assetId: 'watch', title: '怀表', source: 'prop', path: [] }
  const { onConfirm } = openPicker({ extraImages: [set, otherSet, prop] })
  navigate('布景')
  const folder = screen.getByRole('button', { name: '外景' })
  expect(folder).not.toHaveAttribute('aria-pressed')
  expect(folder.firstElementChild).toHaveClass('aspect-[4/3]')
  expect(screen.queryByRole('button', { name: '怀表' })).not.toBeInTheDocument()
  fireEvent.click(folder)
  expect(screen.getByRole('button', { name: '院落' }).className).toBe(folder.className)
  const search = screen.getByRole('searchbox', { name: '搜索参考图' })
  fireEvent.change(search, { target: { value: '大厅' } })
  click('大厅')
  navigate('道具')
  expect(screen.queryByRole('button', { name: '院落' })).not.toBeInTheDocument()
  click('怀表')
  click('添加 2 张')
  expect(onConfirm).toHaveBeenCalledWith([otherSet, prop])
})

test('shows only the shot title on storyboard cards, including search results', () => {
  openPicker()
  expect(screen.getByRole('button', { name: storyboard.title })).toHaveTextContent(/^分镜草图$/)
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索参考图' }), { target: { value: '同场分镜' } })
  const card = screen.getByRole('button', { name: storyboard.title })
  expect(card).toHaveTextContent(/^分镜草图$/)
  expect(card).not.toHaveAttribute('aria-description', storyboard.detail)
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
