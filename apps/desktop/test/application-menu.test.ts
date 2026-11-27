import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { installApplicationMenu } from '../src/application-menu.js'

const { buildFromTemplate } = vi.hoisted(() => ({
  buildFromTemplate: vi.fn<(items: MenuItemConstructorOptions[]) => unknown>(),
}))
vi.mock('electron', () => ({
  Menu: { getApplicationMenu: () => null, buildFromTemplate, setApplicationMenu: vi.fn() },
}))
vi.mock('../src/camera-ipc.js', () => ({ createCameraMenuItem: () => ({ label: 'Camera Studio' }) }))
afterEach(() => vi.unstubAllGlobals())

it.each(['win32', 'linux'])('binds Ctrl+Q to the native File > Quit command on %s', (platform) => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
  installApplicationMenu()
  const menu = buildFromTemplate.mock.lastCall![0]
  expect(menu.find((item) => item.role === 'fileMenu')?.submenu).toContainEqual({
    role: 'quit', accelerator: 'Ctrl+Q',
  })
})
