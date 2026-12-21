export const windowChromeChannels = {
  listMenu: 'desktop-chrome:list-menu',
  openMenu: 'desktop-chrome:open-menu',
  setTheme: 'desktop-chrome:set-theme',
} as const

export type WindowMenuItem = { index: number; label: string }

export type WindowChrome = {
  listMenu(): Promise<WindowMenuItem[]>
  openMenu(index: number, x: number, y: number): Promise<void>
  setTheme(theme: 'system' | 'light' | 'dark'): Promise<void>
}
