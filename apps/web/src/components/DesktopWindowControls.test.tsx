import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { WindowControls, WindowControlState } from '../../../desktop/src/window-controls-protocol.js'
import { initI18n } from '../i18n/index.js'
import { DesktopWindowControls } from './DesktopWindowControls.js'

function createControls() {
  let emit: (state: WindowControlState) => void = () => {}
  const controls: WindowControls = {
    close: vi.fn(async () => {}),
    minimize: vi.fn(async () => {}),
    toggleFullScreen: vi.fn(async () => {}),
    zoom: vi.fn(async () => {}),
    tile: vi.fn(async () => {}),
    moveToDisplay: vi.fn(async () => {}),
    getState: vi.fn(async () => ({
      focused: true,
      fullScreen: false,
      displays: [],
    })),
    onState: vi.fn((listener) => {
      emit = listener
      return () => {}
    }),
  }
  return { controls, emit: (state: WindowControlState) => emit(state) }
}

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

test('keeps close, minimize, full screen, zoom and tiling wired to the main process', async () => {
  const { controls } = createControls()
  render(<DesktopWindowControls controls={controls} />)

  fireEvent.click(screen.getByRole('button', { name: '关闭窗口' }))
  expect(controls.close).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByRole('button', { name: '最小化窗口' }))
  expect(controls.minimize).toHaveBeenCalledOnce()

  const green = screen.getByRole('button', { name: '进入全屏' })
  fireEvent.click(green)
  expect(controls.toggleFullScreen).toHaveBeenCalledOnce()

  fireEvent.click(green, { altKey: true })
  expect(controls.zoom).toHaveBeenCalledOnce()

  await act(async () => {
    fireEvent.pointerEnter(green)
    await new Promise((resolve) => setTimeout(resolve, 220))
  })
  expect(screen.getByText('移动与调整')).toBeInTheDocument()
  expect(screen.getByText('填充与四角')).toBeInTheDocument()
  fireEvent.click(await screen.findByRole('menuitem', { name: '平铺到左侧' }))
  expect(controls.tile).toHaveBeenCalledWith('left')

  await act(async () => {
    fireEvent.pointerEnter(green)
    await new Promise((resolve) => setTimeout(resolve, 220))
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: '平铺到左上角' }))
  expect(controls.tile).toHaveBeenCalledWith('topLeft')
})

test('shows the green hover menu and closes it when the window loses focus', async () => {
  const { controls, emit } = createControls()
  render(<DesktopWindowControls controls={controls} />)

  const green = screen.getByRole('button', { name: '进入全屏' })
  await act(async () => {
    fireEvent.pointerEnter(green)
    await new Promise((resolve) => setTimeout(resolve, 220))
  })
  expect(screen.getByRole('menu', { name: '窗口调整' })).toBeInTheDocument()

  act(() => emit({
    focused: false,
    fullScreen: false,
    displays: [],
  }))
  expect(screen.queryByRole('menu', { name: '窗口调整' })).not.toBeInTheDocument()
})

test('hands fullscreen window chrome over to macOS', async () => {
  const { controls, emit } = createControls()
  render(<DesktopWindowControls controls={controls} />)
  await act(async () => {})

  act(() => emit({ focused: true, fullScreen: true, displays: [] }))
  expect(screen.queryByRole('button', { name: '关闭窗口' })).not.toBeInTheDocument()
  expect(document.documentElement).toHaveAttribute('data-window-fullscreen', 'true')

  act(() => emit({ focused: true, fullScreen: false, displays: [] }))
  expect(screen.getByRole('button', { name: '关闭窗口' })).toBeInTheDocument()
  expect(document.documentElement).toHaveAttribute('data-window-fullscreen', 'false')
})

test('shows the native-style Full Screen submenu and hands fullscreen chrome to macOS', async () => {
  const { controls, emit } = createControls()
  render(<DesktopWindowControls controls={controls} />)
  await act(async () => {})

  const windowedState = {
    focused: true,
    fullScreen: false,
    displays: [
      { id: 1, label: 'Built-in Display', index: 1, current: true },
      { id: 2, label: 'DELL P2415Q', index: 2, current: false },
    ],
  }

  act(() => emit(windowedState))
  const green = screen.getByRole('button', { name: '进入全屏' })
  fireEvent.keyDown(green, { key: 'ArrowDown' })
  const menu = screen.getByRole('menu', { name: '窗口调整' })
  expect(within(menu).getByRole('menuitem', { name: '平铺到左侧' })).toBeEnabled()
  expect(within(menu).queryByRole('menuitem', { name: '还原窗口' })).not.toBeInTheDocument()
  expect(within(menu).getAllByRole('menuitem').slice(-2)).toEqual([
    within(menu).getByRole('menuitem', { name: '全屏幕' }),
    within(menu).getByRole('menuitem', { name: 'DELL P2415Q' }),
  ])

  const fullScreen = within(menu).getByRole('menuitem', { name: '全屏幕' })
  expect(fullScreen).toHaveAttribute('aria-haspopup', 'menu')
  expect(fullScreen).toHaveAttribute('aria-expanded', 'false')
  fireEvent.pointerEnter(fullScreen)
  expect(fullScreen).toHaveAttribute('aria-expanded', 'true')
  const submenu = within(menu).getByRole('menu', { name: '全屏幕' })
  expect(within(submenu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    '整个屏幕',
    '屏幕左侧',
    '屏幕右侧',
  ])

  fireEvent.click(within(submenu).getByRole('menuitem', { name: '屏幕左侧' }))
  expect(controls.tile).toHaveBeenCalledWith('left')
  expect(screen.queryByRole('menu', { name: '窗口调整' })).not.toBeInTheDocument()

  fireEvent.keyDown(green, { key: 'ArrowDown' })
  const reopenedMenu = screen.getByRole('menu', { name: '窗口调整' })
  fireEvent.pointerEnter(within(reopenedMenu).getByRole('menuitem', { name: '全屏幕' }))
  fireEvent.click(within(reopenedMenu).getByRole('menuitem', { name: '屏幕右侧' }))
  expect(controls.tile).toHaveBeenLastCalledWith('right')
  expect(screen.queryByRole('menu', { name: '窗口调整' })).not.toBeInTheDocument()

  fireEvent.keyDown(green, { key: 'ArrowDown' })
  fireEvent.click(within(screen.getByRole('menu', { name: '窗口调整' })).getByRole('menuitem', { name: '全屏幕' }))
  fireEvent.click(screen.getByRole('menuitem', { name: '整个屏幕' }))
  expect(controls.toggleFullScreen).toHaveBeenCalledOnce()

  act(() => emit({ ...windowedState, fullScreen: true }))
  expect(screen.queryByRole('button', { name: '关闭窗口' })).not.toBeInTheDocument()
  expect(screen.queryByRole('menu', { name: '窗口调整' })).not.toBeInTheDocument()

  act(() => emit(windowedState))
  fireEvent.keyDown(screen.getByRole('button', { name: '进入全屏' }), { key: 'ArrowDown' })
  expect(screen.getByRole('menuitem', { name: '平铺到左侧' })).toBeEnabled()

  fireEvent.pointerEnter(screen.getByRole('menuitem', { name: '全屏幕' }))
  fireEvent.keyDown(screen.getByRole('menuitem', { name: '整个屏幕' }), { key: 'ArrowLeft' })
  expect(screen.queryByRole('menu', { name: '全屏幕' })).not.toBeInTheDocument()
})

test('lists other connected displays and hides the section when only the current display remains', async () => {
  const { controls, emit } = createControls()
  render(<DesktopWindowControls controls={controls} />)
  await act(async () => {})

  const current = { id: 1, label: 'Built-in Display', index: 1, current: true }
  const external = { id: 2, label: 'DELL P2415Q', index: 2, current: false }
  const unnamed = { id: 3, label: '', index: 3, current: false }
  const state = { focused: true, fullScreen: false }
  fireEvent.keyDown(screen.getByRole('button', { name: '进入全屏' }), { key: 'ArrowDown' })
  expect(screen.queryByText('移到显示器')).not.toBeInTheDocument()

  act(() => emit({ ...state, displays: [current, external, unnamed] }))
  expect(screen.getByText('移到显示器')).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: current.label })).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: '显示器 3' })).toBeEnabled()

  act(() => emit({ ...state, displays: [current] }))
  expect(screen.queryByText('移到显示器')).not.toBeInTheDocument()

  act(() => emit({ ...state, displays: [current, external] }))
  fireEvent.click(screen.getByRole('menuitem', { name: external.label }))
  expect(controls.moveToDisplay).toHaveBeenCalledWith(external.id)
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})
