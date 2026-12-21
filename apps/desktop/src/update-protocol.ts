export const updateChannels = {
  getState: 'desktop-update:get-state',
  state: 'desktop-update:state',
  start: 'desktop-update:start',
} as const

export type DesktopUpdateState =
  | { status: 'idle' }
  | { status: 'available' | 'installing'; version: string }
  | { status: 'downloading'; version: string; percent: number }

export type DesktopUpdate = {
  getState(): Promise<DesktopUpdateState>
  onState(listener: (state: DesktopUpdateState) => void): () => void
  start(version: string): Promise<void>
}
