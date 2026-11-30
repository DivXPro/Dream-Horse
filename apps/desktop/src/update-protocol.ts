export const updateChannels = {
  getState: 'desktop-update:get-state',
  state: 'desktop-update:state',
  download: 'desktop-update:download',
  openInstaller: 'desktop-update:open-installer',
} as const

export type DesktopUpdateState =
  | { status: 'idle' }
  | { status: 'available' | 'ready'; version: string }
  | { status: 'downloading'; version: string; percent: number }

export type DesktopUpdate = {
  getState(): Promise<DesktopUpdateState>
  onState(listener: (state: DesktopUpdateState) => void): () => void
  download(): Promise<void>
  openInstaller(): Promise<void>
}
