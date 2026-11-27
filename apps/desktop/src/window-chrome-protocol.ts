export const windowChromeChannels = {
  listMenu: 'desktop-chrome:list-menu',
  openMenu: 'desktop-chrome:open-menu',
  setTheme: 'desktop-chrome:set-theme',
} as const

export const macWindowControlChannels = {
  minimize: 'desktop-mac-window:minimize',
  toggleFullScreen: 'desktop-mac-window:toggle-full-screen',
  close: 'desktop-mac-window:close',
} as const

export type WindowMenuItem = { index: number; label: string }

export type WindowChrome = {
  listMenu(): Promise<WindowMenuItem[]>
  openMenu(index: number, x: number, y: number): Promise<void>
  setTheme(theme: 'system' | 'light' | 'dark'): Promise<void>
}

export type MacWindowControls = {
  minimize(): Promise<void>
  toggleFullScreen(): Promise<void>
  close(): Promise<void>
}
